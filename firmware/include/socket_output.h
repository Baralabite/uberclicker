#pragma once
#include <stdint.h>
#include <stddef.h>
namespace socket_output {
enum class Result { Pending, Rejected, Sent, Unknown };

// One nonblocking connection per destination. Poll until a terminal result,
// passing current=false on cancellation or expiry to close the socket.
class Sender {
  int fd = -1;
  char status[13];
  size_t received = 0;
  bool written = false;
  Result finish(Result result);
  Result httpResult();

public:
  bool busy() const { return fd >= 0; }
  // IPv4 is network byte order. Payload must remain valid until completion.
  Result poll(bool tcp, uint32_t address, uint16_t port, const uint8_t *bytes, size_t size,
              bool (*current)(void *), void *context, bool http = false);
};
} // namespace socket_output
