#include "socket_output.h"
#ifdef ARDUINO
#include <lwip/sockets.h>
#else
#include <sys/socket.h>
#include <sys/select.h>
#include <arpa/inet.h>
#include <unistd.h>
#endif
#include <fcntl.h>
#include <errno.h>
#include <string.h>
namespace socket_output {
Result Sender::finish(Result result) {
  if (fd >= 0) {
    close(fd);
    fd = -1;
  }
  return result;
}

Result Sender::poll(bool tcp, uint32_t address, uint16_t port, const uint8_t *bytes, size_t size,
                    bool (*current)(void *), void *context) {
  if (!size || size > 160 || !port || !current(context)) {
    return finish(Result::Rejected);
  }
  if (fd < 0) {
    fd = socket(AF_INET, tcp ? SOCK_STREAM : SOCK_DGRAM, 0);
    if (fd < 0 || fcntl(fd, F_SETFL, O_NONBLOCK) < 0) {
      return finish(Result::Rejected);
    }
#if !defined(ARDUINO) && defined(SO_NOSIGPIPE)
    int yes = 1;
    setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &yes, sizeof(yes));
#endif
    sockaddr_in endpoint{};
    endpoint.sin_family = AF_INET;
    endpoint.sin_port = htons(port);
    endpoint.sin_addr.s_addr = address;
    if (connect(fd, reinterpret_cast<sockaddr *>(&endpoint), sizeof(endpoint)) != 0) {
      return errno == EINPROGRESS ? Result::Pending : finish(Result::Rejected);
    }
  } else {
    fd_set writable;
    FD_ZERO(&writable);
    FD_SET(fd, &writable);
    timeval timeout{};
    int ready = select(fd + 1, nullptr, &writable, nullptr, &timeout);
    if (ready == 0) {
      return Result::Pending;
    }
    int error = 0;
    socklen_t length = sizeof(error);
    if (ready < 0 || getsockopt(fd, SOL_SOCKET, SO_ERROR, &error, &length) != 0 || error != 0) {
      return finish(Result::Rejected);
    }
  }
  if (!current(context)) {
    return finish(Result::Rejected);
  }
#ifdef MSG_NOSIGNAL
  constexpr int flags = MSG_DONTWAIT | MSG_NOSIGNAL;
#else
  constexpr int flags = MSG_DONTWAIT;
#endif
  if (::send(fd, bytes, size, flags) != ssize_t(size)) {
    return finish(Result::Unknown);
  }
  return finish(Result::Sent);
}
} // namespace socket_output
