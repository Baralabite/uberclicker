import { TBEAM, checkDevice, sha256 } from './validate.mjs';
import { Transport } from './vendor/esptool-js-0.7.0.js';

export class FlashTransport extends Transport {
  async write(bytes) {
    // The pinned transport leaks its writer lock when a serial write rejects.
    const writer = this.device.writable.getWriter();
    try {
      await writer.write(this.slipWriter(bytes));
    } finally {
      writer.releaseLock();
    }
  }

  async disconnect() {
    // readLoop releases its reader on cancellation. Close directly so a lock error
    // is reported instead of polling for an unlock indefinitely.
    try {
      if (this.device.readable?.locked) await this.reader?.cancel();
    } finally {
      this.reader = undefined;
      await this.device.close();
    }
  }
}

// All bytes must have passed verifyRelease before this object is constructed.
export class FlashSession {
  constructor(release, loader, transport) {
    Object.assign(this, { ...release, loader, transport, ready: false });
  }
  async connect(mode, eraseConsent) {
    if (!['preserve', 'erase'].includes(mode) || (mode === 'erase' && !eraseConsent)) throw new Error('Full erase needs explicit consent.');
    const tbeam = this.manifest.board === TBEAM;
    await this.loader.main(tbeam ? 'no_reset' : 'default_reset');
    checkDevice(this.loader.chip.CHIP_NAME, await this.loader.detectFlashSize(), this.manifest.board);
    if (tbeam) {
      const mac = await this.loader.chip.readMac(this.loader);
      if (!this.transport.device.matchesSerial(mac)) throw new Error('Bootloader does not match the selected receiver.');
    }
    if (mode === 'preserve') {
      const table = this.manifest.images.find(i => i.file === 'partitions.bin');
      const current = await this.loader.readFlash(table.offset, table.size);
      if (await sha256(current) !== table.sha256) throw new Error('Partition layout differs. Preserve mode cannot proceed. Review full erase consequences before changing mode.');
    }
    this.mode = mode;
    this.ready = true;
  }
  async write(reportProgress) {
    if (!this.ready) throw new Error('Connect and verify compatibility first.');
    this.ready = false;
    const { images } = this.manifest;
    let imageBytes = 0;
    const starts = images.map(image => {
      const start = imageBytes;
      imageBytes += image.size;
      return start;
    });
    // Each image is written once and read back once. Reserve 100% for a verified reset.
    const progress = (phase, bytes) => reportProgress?.(phase, Math.min(99, Math.floor(100 * bytes / (2 * imageBytes))));
    await this.loader.writeFlash({ fileArray: this.files, flashMode: 'keep', flashFreq: 'keep',
      flashSize: 'keep', eraseAll: this.mode === 'erase', compress: true,
      reportProgress: (index, written, compressedSize) =>
        progress('Writing', starts[index] + images[index].size * written / compressedSize) });
    progress('Verifying', imageBytes);
    for (const [index, image] of images.entries()) {
      const bytes = await this.loader.readFlash(image.offset, image.size, (_chunk, read) =>
        progress('Verifying', imageBytes + starts[index] + read));
      if (await sha256(bytes) !== image.sha256) throw new Error(`Read-back verification failed: ${image.file}. Reconnect and reinstall.`);
    }
    progress('Restarting', 2 * imageBytes);
    if (this.manifest.board === TBEAM) {
      // ESP32-S3 native USB can stay in download mode after an RTS reset.
      // Follow esptool's ESP32S3ROM watchdog_reset with forced download cleared.
      const protect = 0x600080b0;
      await this.loader.writeReg(0x6000812c, 0, 1);
      await this.loader.writeReg(protect, 0x50d83aa1);
      await this.loader.writeReg(0x6000809c, 20000);
      try {
        await this.loader.writeReg(0x60008098, 0xd0000102);
        await this.loader.writeReg(protect, 0);
      } catch {
        // Reset can disconnect USB before the final register acknowledgement.
      }
      await this.transport.device.waitForReceiver();
    } else {
      await this.loader.after('hard_reset');
    }
  }
  invalidate() { this.ready = false; }
  async disconnect() {
    this.invalidate();
    await this.transport.disconnect();
  }
}
