#pragma once
#include <stdint.h>
#include <stddef.h>
namespace socket_output {
enum class Result { Pending, Rejected, Sent, Unknown };

// One nonblocking connection per destination. Poll until a terminal result,
// passing current=false on cancellation or expiry to close the socket.
class Sender {
  int fd = -1;
  Result finish(Result result);

public:
  bool busy() const { return fd >= 0; }
  // IPv4 is network byte order. Payload must remain valid until completion.
  Result poll(bool tcp, uint32_t address, uint16_t port, const uint8_t *bytes, size_t size,
              bool (*current)(void *), void *context);
};
} // namespace socket_output
