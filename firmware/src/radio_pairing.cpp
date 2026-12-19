#include "radio_pairing.h"
#ifdef HOST_TEST_OPENSSL
#include <openssl/evp.h>
#include <openssl/rand.h>
#include <openssl/sha.h>
#else
#include <esp_random.h>
#include <mbedtls/ecdh.h>
#include <mbedtls/sha256.h>
#endif

namespace radio_pairing {
namespace {
using radio_protocol::read64;
using radio_protocol::write64;
enum Kind : uint8_t { Offer = 1, Join, Reveal, Approve, Transfer, Receipt };
constexpr size_t Payload = 41; // key, counter floor, preset
constexpr uint8_t Base[32] = {9};
constexpr uint8_t Nonce[12] = {}; // One encryption per fresh, transcript-specific wrapping key.

void wipe(void *data, size_t size) {
  volatile uint8_t *p = static_cast<uint8_t *>(data);
  while (size--) {
    *p++ = 0;
  }
}
bool equal(const uint8_t *a, const uint8_t *b, size_t size) {
  volatile uint8_t diff = 0;
  for (size_t i = 0; i < size; ++i) {
    diff = diff | (a[i] ^ b[i]);
  }
  return !diff;
}
bool hash(const uint8_t *p, size_t n, uint8_t *digest) {
#ifdef HOST_TEST_OPENSSL
  return SHA256(p, n, digest) != nullptr;
#else
  return mbedtls_sha256(p, n, digest, 0) == 0;
#endif
}
#ifndef HOST_TEST_OPENSSL
int randomBytes(void *, unsigned char *p, size_t size) {
  esp_fill_random(p, size);
  return 0;
}
#endif
bool generate(uint8_t *p) {
#ifdef HOST_TEST_OPENSSL
  return RAND_bytes(p, 32) == 1;
#else
  // Firmware starts the Bluetooth controller before enabling the pairing menu.
  esp_fill_random(p, 32);
  return true;
#endif
}
bool exchange(const uint8_t *secret, const uint8_t *peer, uint8_t *shared) {
#ifdef HOST_TEST_OPENSSL
  auto *local = EVP_PKEY_new_raw_private_key(EVP_PKEY_X25519, nullptr, secret, 32);
  auto *remote = EVP_PKEY_new_raw_public_key(EVP_PKEY_X25519, nullptr, peer, 32);
  auto *ctx = local ? EVP_PKEY_CTX_new(local, nullptr) : nullptr;
  size_t size = 32;
  bool ok = ctx && remote && EVP_PKEY_derive_init(ctx) == 1 &&
            EVP_PKEY_derive_set_peer(ctx, remote) == 1 &&
            EVP_PKEY_derive(ctx, shared, &size) == 1 && size == 32;
  EVP_PKEY_CTX_free(ctx);
  EVP_PKEY_free(remote);
  EVP_PKEY_free(local);
#else
  mbedtls_ecp_group group;
  mbedtls_ecp_point point;
  mbedtls_mpi d, z;
  mbedtls_ecp_group_init(&group);
  mbedtls_ecp_point_init(&point);
  mbedtls_mpi_init(&d);
  mbedtls_mpi_init(&z);
  bool ok = mbedtls_ecp_group_load(&group, MBEDTLS_ECP_DP_CURVE25519) == 0 &&
            mbedtls_mpi_read_binary_le(&d, secret, 32) == 0 &&
            mbedtls_ecp_point_read_binary(&group, &point, peer, 32) == 0 &&
            mbedtls_ecdh_compute_shared(&group, &z, &point, &d, randomBytes, nullptr) == 0 &&
            mbedtls_mpi_write_binary_le(&z, shared, 32) == 0;
  mbedtls_mpi_free(&z);
  mbedtls_mpi_free(&d);
  mbedtls_ecp_point_free(&point);
  mbedtls_ecp_group_free(&group);
#endif
  const uint8_t zero[32] = {};
  return ok && !equal(shared, zero, 32);
}

// HKDF-SHA256 single-block expansion, with a distinct label for each purpose.
bool expand(const uint8_t *prk, uint8_t purpose, uint8_t *out, size_t n) {
  const uint8_t info[] = {'U', 'P', 1, purpose, 1};
  uint8_t digest[32];
  bool ok = radio_protocol::mac(prk, info, sizeof(info), digest);
  if (ok) {
    memcpy(out, digest, n);
  }
  wipe(digest, sizeof(digest));
  return ok;
}
} // namespace

void Session::close() {
  wipe(secret_, sizeof(secret_));
  wipe(wrap_, sizeof(wrap_));
  wipe(approval_, sizeof(approval_));
  wipe(receipt_, sizeof(receipt_));
  *this = Session{};
}
void Session::fail() {
  close();
  state_ = State::Failed;
}
void Session::expire(uint32_t now) {
  if (!active() || state_ == State::Failed || state_ == State::Unconfirmed ||
      uint32_t(now - started_) < WindowMs) {
    return;
  }
  auto result = state_ == State::Saved ? State::Saved :
                state_ == State::Sending ? State::Unconfirmed : State::Failed;
  close();
  state_ = result;
  started_ = now;
}
void Session::queue(uint8_t kind, const uint8_t *data, size_t size, uint32_t now) {
  pending_ = {};
  pending_.bytes[0] = 'U';
  pending_.bytes[1] = 'P';
  pending_.bytes[2] = 1;
  pending_.bytes[3] = kind;
  memcpy(pending_.bytes + 4, data, size);
  pending_.size = 4 + size;
  due_ = tx_ ? now : now + 120; // Allow the initiator to switch back to receive.
}
void Session::start(bool tx, uint64_t self, uint32_t now, Commit commit) {
  close();
  tx_ = tx;
  commit_ = commit;
  started_ = now;
  memcpy(transcript_, "UP1:", 4);
  auto *identity = transcript_ + (tx ? 4 : 44);
  write64(identity, self);
  if (!self || self >> 48 || !commit || !generate(secret_)) {
    return fail();
  }
  secret_[0] &= 248;
  secret_[31] = (secret_[31] & 127) | 64;
  if (!exchange(secret_, Base, identity + 8)) {
    return fail();
  }
  state_ = State::Searching;
  if (tx) {
    // Commit before learning the RX public key. Reveal only after locking one
    // response. Neither side allows peer changes or a second code per attempt.
    if (!hash(transcript_, 44, commitment_)) {
      return fail();
    }
    queue(Offer, commitment_, 32, now);
  }
}
bool Session::derive(uint32_t now) {
  const uint64_t sender = read64(transcript_ + 4), receiver = read64(transcript_ + 44);
  uint8_t salt[32], shared[32], prk[32], digits[4];
  bool ok = sender && receiver && sender != receiver && !(sender >> 48) && !(receiver >> 48) &&
            !equal(transcript_ + 12, transcript_ + 52, 32) &&
            hash(transcript_, sizeof(transcript_), salt) &&
            exchange(secret_, transcript_ + (tx_ ? 52 : 12), shared) &&
            radio_protocol::mac(salt, shared, sizeof(shared), prk) &&
            expand(prk, 1, digits, 4) && expand(prk, 2, wrap_, 32) &&
            expand(prk, 3, approval_, 16) && expand(prk, 4, receipt_, 16);
  wipe(secret_, sizeof(secret_));
  wipe(shared, sizeof(shared));
  wipe(prk, sizeof(prk));
  if (ok) {
    code_ = ((uint32_t(digits[0]) << 24) | (uint32_t(digits[1]) << 16) |
             (uint32_t(digits[2]) << 8) | digits[3]) % 1000000;
    compareAt_ = now;
    state_ = State::Compare;
  }
  return ok;
}
void Session::confirm(uint32_t now) {
  expire(now);
  if (displayState(now) != State::Compare) {
    return; // Do not accept a rapid menu double tap during the e-paper refresh.
  }
  state_ = State::Waiting;
  if (!tx_) {
    queue(Approve, approval_, 16, now);
  } else if (approved_) {
    share(now);
  }
}
void Session::share(uint32_t now) {
  Group group;
  if (!commit_(true, read64(transcript_ + 44), group) || !group.key.valid() || !group.floor) {
    wipe(&group, sizeof(group));
    return fail();
  }
  uint8_t clear[Payload], sealed[Payload + 16];
  memcpy(clear, group.key.bytes, 32);
  write64(clear + 32, group.floor);
  clear[40] = group.longRange;
  wipe(&group, sizeof(group));
  bool ok = radio_protocol::aesGcm(true, wrap_, Nonce, transcript_, sizeof(transcript_),
                                   clear, Payload, sealed, sealed + Payload);
  wipe(clear, sizeof(clear));
  wipe(wrap_, sizeof(wrap_));
  if (!ok) {
    return fail();
  }
  state_ = State::Sending;
  queue(Transfer, sealed, sizeof(sealed), now);
}
void Session::receive(const uint8_t *data, size_t size, uint32_t now) {
  expire(now);
  if (size < 4 || size > MaxSize || memcmp(data, "UP\1", 3) != 0) {
    return;
  }
  const auto kind = data[3];
  const auto *p = data + 4;
  if (tx_) {
    if (state_ == State::Searching && kind == Join && size == 60 && equal(p, commitment_, 16)) {
      memcpy(transcript_ + 44, p + 16, 40);
      if (!derive(now)) {
        return fail();
      }
      queue(Reveal, transcript_ + 4, 40, now);
    } else if ((state_ == State::Compare || state_ == State::Waiting) &&
               kind == Approve && size == 20 && equal(p, approval_, 16)) {
      approved_ = true;
      if (state_ == State::Waiting) {
        share(now);
      }
    } else if (state_ == State::Sending && kind == Receipt && size == 20 && equal(p, receipt_, 16)) {
      close();
      state_ = State::Saved;
      started_ = now;
    }
    return;
  }
  if (state_ == State::Searching && kind == Offer && size == 36) {
    if (joined_ && !equal(commitment_, p, 32)) {
      return;
    }
    joined_ = true;
    memcpy(commitment_, p, 32);
    uint8_t join[56];
    memcpy(join, p, 16);
    memcpy(join + 16, transcript_ + 44, 40);
    queue(Join, join, sizeof(join), now);
  } else if (joined_ && kind == Reveal && size == 44) {
    if (state_ == State::Searching) {
      uint8_t digest[32];
      memcpy(transcript_ + 4, p, 40);
      if (!hash(transcript_, 44, digest) || !equal(digest, commitment_, 32)) {
        return;
      }
      if (!derive(now)) {
        return fail();
      }
      pending_ = {};
    } else if (state_ == State::Waiting && equal(p, transcript_ + 4, 40)) {
      queue(Approve, approval_, 16, now);
    }
  } else if (kind == Transfer && size == MaxSize) {
    if (state_ == State::Saved && transfer_.size && equal(data, transfer_.bytes, size)) {
      queue(Receipt, receipt_, 16, now);
    } else if (state_ == State::Waiting) {
      uint8_t clear[Payload], tag[16];
      memcpy(tag, p + Payload, 16);
      if (!radio_protocol::aesGcm(false, wrap_, Nonce, transcript_, sizeof(transcript_),
                                  p, Payload, clear, tag)) {
        return;
      }
      Group group;
      memcpy(group.key.bytes, clear, 32);
      group.floor = read64(clear + 32);
      group.longRange = clear[40] == 1;
      bool saved = clear[40] <= 1 && group.key.valid() && group.floor &&
                   commit_(false, read64(transcript_ + 4), group);
      wipe(&group, sizeof(group));
      wipe(clear, sizeof(clear));
      wipe(wrap_, sizeof(wrap_));
      if (!saved) {
        return fail();
      }
      state_ = State::Saved;
      memcpy(transfer_.bytes, data, size);
      transfer_.size = size;
      queue(Receipt, receipt_, 16, now);
    }
  }
}
bool Session::poll(uint32_t now, Frame &out) {
  expire(now);
  if (!pending_.size || int32_t(now - due_) < 0) {
    return false;
  }
  out = pending_;
  if (tx_) {
    due_ = now + 1800;
  } else {
    pending_ = {};
  }
  return true;
}
} // namespace radio_pairing
