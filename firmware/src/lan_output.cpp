#include "lan_output.h"
#include <Arduino.h>
#include <ESPmDNS.h>
#include <WiFi.h>
#include <lwip/sockets.h>
#include <fcntl.h>
#include <errno.h>
#include <netinet/tcp.h>

namespace lan_output {
namespace {
constexpr uint16_t Port = 45972;
constexpr size_t MaxClients = 8;
bool enabled = false, advertised = false;
int listener = -1;
int clients[MaxClients] = {-1, -1, -1, -1, -1, -1, -1, -1};
char id[13]{}, name[25]{};
IPAddress address;
uint32_t retryAt = 0, heartbeatAt = 0, pollAt = 0;

void closeSocket(int &fd) {
  if (fd >= 0) close(fd);
  fd = -1;
}
void stop() {
  for (int &fd : clients) closeSocket(fd);
  closeSocket(listener);
  if (advertised) MDNS.end();
  advertised = false;
}
bool nonblocking(int fd) {
  return fcntl(fd, F_SETFL, O_NONBLOCK) == 0;
}
bool start() {
  listener = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  if (listener < 0) return false;
  int yes = 1;
  setsockopt(listener, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof(yes));
  sockaddr_in local{};
  local.sin_family = AF_INET;
  local.sin_port = htons(Port);
  local.sin_addr.s_addr = uint32_t(address);
  if (!nonblocking(listener) || bind(listener, (sockaddr *)&local, sizeof(local)) != 0 ||
      listen(listener, MaxClients) != 0) {
    stop();
    return false;
  }
  String instance = String("Clikka-") + id;
  if (!MDNS.begin(instance)) {
    MDNS.end();
    stop();
    return false;
  }
  advertised = true;
  MDNS.setInstanceName(instance);
  if (!MDNS.addService("clikka", "tcp", Port)) {
    stop();
    return false;
  }
  MDNS.addServiceTxt("clikka", "tcp", "v", "1");
  MDNS.addServiceTxt("clikka", "tcp", "id", static_cast<const char *>(id));
  MDNS.addServiceTxt("clikka", "tcp", "name", static_cast<const char *>(name));
  return true;
}
size_t frame(char (&line)[384], const radio_broadcast::Packet *packet = nullptr) {
  JsonDocument doc;
  doc["v"] = 1;
  doc["type"] = packet ? "cue" : "hello";
  doc["transmitterId"] = id;
  doc["transmitterName"] = name;
  if (packet) {
    char key[32];
    snprintf(key, sizeof(key), "%s:%08lx:%08lx", id,
             (unsigned long)packet->boot, (unsigned long)packet->sequence);
    doc["idempotencyKey"] = key;
    doc["button"] = packet->direction == radio_broadcast::Next ? "next" : "previous";
  }
  size_t size = serializeJson(doc, line, sizeof(line) - 1);
  if (!size || size >= sizeof(line) - 1) return 0;
  line[size++] = '\n';
  return size;
}
bool sendFrame(int &fd, const char *line, size_t size) {
  if (send(fd, line, size, MSG_DONTWAIT) == (int)size) return true;
  // Do not retain an incomplete frame or queue cues for a slow/disconnected listener.
  closeSocket(fd);
  return false;
}
}

void configure(bool value, uint64_t device, const char *deviceName) {
  char nextId[13];
  snprintf(nextId, sizeof(nextId), "%012llx", (unsigned long long)device);
  if (enabled == value && !strcmp(nextId, id) && !strcmp(name, deviceName)) return;
  stop();
  enabled = value;
  strlcpy(id, nextId, sizeof(id));
  strlcpy(name, deviceName, sizeof(name));
  retryAt = millis() - 5000;
}
void poll() {
  uint32_t now = millis();
  if (uint32_t(now - pollAt) < 20) return;
  pollAt = now;
  if (!enabled || WiFi.status() != WL_CONNECTED) {
    if (listener >= 0) stop();
    return;
  }
  IPAddress ip = WiFi.localIP();
  if (ip != address) {
    stop();
    address = ip;
    retryAt = now - 5000;
  }
  if (listener < 0) {
    if (uint32_t(now - retryAt) < 5000) return;
    retryAt = now;
    if (!start()) return;
  }
  // These sockets are server-push only. EOF or unexpected data closes the connection.
  for (int &fd : clients) {
    if (fd < 0) continue;
    uint8_t byte;
    int result = recv(fd, &byte, 1, MSG_DONTWAIT);
    if (result >= 0 || (errno != EAGAIN && errno != EWOULDBLOCK)) closeSocket(fd);
  }
  int fd = accept(listener, nullptr, nullptr);
  if (fd >= 0) {
    int yes = 1;
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &yes, sizeof(yes));
    for (int &client : clients) {
      if (client != -1 || !nonblocking(fd)) continue;
      char hello[384];
      size_t size = frame(hello);
      if (size && sendFrame(fd, hello, size)) {
        client = fd;
        fd = -1;
      }
      break;
    }
    closeSocket(fd);
  }
  if (uint32_t(now - heartbeatAt) >= 5000) {
    heartbeatAt = now;
    char hello[384];
    size_t size = frame(hello);
    if (size) for (int &client : clients) if (client >= 0) sendFrame(client, hello, size);
  }
}
outputs::Result submit(const radio_broadcast::Packet &packet) {
  if (!enabled || WiFi.status() != WL_CONNECTED || listener < 0 || packet.id == 0 || packet.direction == radio_broadcast::Beacon) {
    return outputs::Result::Rejected;
  }
  char line[384];
  size_t size = frame(line, &packet);
  if (!size) return outputs::Result::Rejected;
  bool sent = false, failed = false;
  for (int &client : clients) {
    if (client < 0) continue;
    if (sendFrame(client, line, size)) sent = true;
    else failed = true;
  }
  return sent ? (failed ? outputs::Result::Unknown : outputs::Result::Submitted) :
         failed ? outputs::Result::Unknown : outputs::Result::Rejected;
}
}
