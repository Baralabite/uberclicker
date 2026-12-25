# Clikka LAN cue protocol v1

LAN mode is independent of Cloud Channels and the USB configuration protocol. A remote advertises DNS-SD service type `_clikka._tcp.local.` while active and available on Wi-Fi. The receiver browses for remote services and establishes TCP connections only for device IDs assigned to its LAN channel.

## Discovery

- Instance name is normally `Clikka-<transmitterId>`.
- TXT properties are `v=1`, `id=<transmitterId>`, and `name=<transmitterName>`.
- IDs are lowercase hexadecimal, 12 characters for M5 hardware or 32 for mobile remotes. Names are 1–80 UTF-8 bytes without control characters.
- The SRV record specifies the TCP port. M5 uses 45972 and mobile devices choose an available port.
- Receivers use the discovered IPv4 addresses, save assignments by ID, and resolve addresses again on reconnect.

## Cue stream

A remote sends UTF-8 JSON objects, one per LF-terminated line, with no binary prefix. Each frame is limited to 512 bytes excluding the LF. The TCP stream is sender-to-receiver only.

The first frame on every connection is a hello, repeated approximately every five seconds as a heartbeat.

```json
{"v":1,"type":"hello","transmitterId":"aabbccddeeff","transmitterName":"Stage clicker"}
```

A real button press sends exactly one frame per configured action to each connected receiver.

```json
{"v":1,"type":"cue","transmitterId":"aabbccddeeff","transmitterName":"Stage clicker","button":"next","idempotencyKey":"aabbccddeeff:00000001:00000002"}
```

The key is the stable ID followed by a colon, a nonzero eight-digit lowercase hexadecimal boot/session ID, another colon, and a nonzero eight-digit lowercase hexadecimal press sequence. Firmware preserves the original hardware press key from its other cue transports. A mobile remote uses a randomly generated session ID and increments its press sequence.

Receivers must validate the protocol version, matched identity, button direction and press key, and require a hello on the connection before accepting cues. An invalid or oversized frame closes the connection. Receivers deduplicate recently seen press keys and disconnect/retry when the stream stops responding for 15 seconds. There are no stored offline cues or delivery acknowledgements. A remote may support up to eight simultaneous listener connections.

LAN Channel mappings and assigned remote identities are stored on each receiver. The transport uses a trusted LAN and provides no cryptographic authentication or encryption. It does not access the cloud API or account billing.
