# Clikka LAN cue protocol v1

LAN mode is independent of Cloud Channels and the USB configuration protocol. A remote advertises DNS-SD service type `_clikka._tcp.local.` while active and available on Wi-Fi. The receiver browses for remote services and establishes TCP connections only for device IDs assigned to its LAN channel.

## Discovery

- Instance name is normally `Clikka-<transmitterId>`.
- TXT properties are `v=1`, `id=<transmitterId>`, and `name=<transmitterName>`.
- IDs are lowercase hexadecimal, 12 characters for M5 hardware or 32 for mobile remotes. Names are 1–80 UTF-8 bytes without control characters.
- The SRV record specifies the TCP port. M5 uses 45972 and mobile devices choose an available port.
- Receivers use the discovered IPv4 addresses, save assignments by ID, and resolve addresses again on reconnect.

## Cue stream

A remote sends UTF-8 JSON objects, one per LF-terminated line, with no binary prefix. Each frame is limited to 512 bytes excluding the LF. Cue connections are sender-to-receiver only. The optional pointer subscription below uses a separate connection.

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

## Optional SuperPointer stream

Pointer-capable phones include `pointer=1` in the same DNS-SD TXT record. A desktop that selects the phone for [SuperPointer](../docs/superpointer.md) opens a **separate** TCP connection to its advertised port and sends one ASCII `P` byte (0x50, no newline) immediately. This is the only permitted receiver input. Never send it on a cue connection or to a remote without this capability.

The normal hello is still first and repeats as a heartbeat. The phone switches this connection to pointer frames only, excluding it from the cue listener count. A cue already in flight during subscription is ignored. Cue-only listeners never receive pointer frames.

```json
{"v":1,"type":"pointer","transmitterId":"0123456789abcdef0123456789abcdef","active":true,"x":0.5,"y":0.045}
{"v":1,"type":"pointer","transmitterId":"0123456789abcdef0123456789abcdef","active":false}
```

Each frame is one JSON line with the existing 512-byte limit. Require the selected 32-character phone ID and a valid hello before accepting samples. Active coordinates are finite numbers in [0, 1], increasing rightwards and downwards. The phone sends up to 50 updates per second and refreshes a stationary hold about every 150 ms. Display only the newest position. Clear it on release, disconnect, or 600 ms without a position, even if hello frames continue. Never route these samples through cue mappings or the cue log.
