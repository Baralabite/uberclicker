#include "action_sequence.h"
#include "output_codec.h"
#include "serial_cue.h"
#include "socket_output.h"
#include <arpa/inet.h>
#include <sys/socket.h>
#include <unistd.h>
#include <cassert>
#include <cstring>
#include <cstdio>
#include <vector>
using outputs::ActionSequence;
using outputs::Result;
using outputs::Ticket;

static void testClickIdentity() {
  radio_broadcast::Packet press;
  press.id = 0xaabbccddeeffULL;
  press.boot = 0x83af291b;
  press.sequence = 1042;
  press.direction = radio_broadcast::Next;
  strcpy(press.name, "Stage \"A\"");
  uint8_t bytes[radio_broadcast::Size];
  radio_broadcast::Key key{{1}};
  assert(radio_broadcast::encode(press, key, bytes));
  radio_broadcast::Packet received;
  assert(radio_broadcast::decode(bytes, sizeof(bytes), key, received));
  char message[192];
  JsonDocument click;
  auto encodeClick = [&](uint32_t seq) {
    const auto size = output_codec::cloudClick(press, seq, 1800000000000LL, message, sizeof(message));
    assert(size && size == strlen(message));
    assert(!deserializeJson(click, message, size));
    assert(click["seq"] == seq);
  };
  encodeClick(1);
  assert(click["button"] == "next" && click["transmitterId"] == "aabbccddeeff");
  assert(click["idempotencyKey"] == "aabbccddeeff:83af291b:00000412");
  assert(received.id == press.id && received.boot == press.boot && received.sequence == 1042);
  char serial[384];
  size_t n = serial_cue::encode(received, 12345, serial);
  assert(n && !memcmp(serial, "CUE:", 4) && serial[n-1] == '\n');
  JsonDocument usb;
  assert(!deserializeJson(usb, serial + 4, n - 5));
  assert(usb["idempotencyKey"] == click["idempotencyKey"] && usb["ms"] == 12345);
  assert(usb["transmitterName"] == press.name && usb["transmitterId"] == click["transmitterId"]);
  assert(usb["button"] == click["button"]);
  uint8_t osc[160];
  const char expected[] = "/clikka/next/key\0\0\0\0,s\0\0aabbccddeeff:83af291b:00000412\0";
  n = output_codec::cueOsc("/clikka/next/key", 100, received, osc, sizeof(osc));
  assert(n == sizeof(expected) && !memcmp(osc, expected, n));
  assert(!strcmp(reinterpret_cast<const char *>(osc + 24), click["idempotencyKey"]));
  assert(!output_codec::cueOsc("/clikka/next/key", 100, received, osc, n - 1));
  n = output_codec::cueOsc("/clikka/next", 1, received, osc, sizeof(osc));
  assert(n && !strcmp(reinterpret_cast<const char *>(osc), "/clikka/next/key"));
  assert(!strcmp(reinterpret_cast<const char *>(osc + 20), ",sss"));
  assert(!strcmp(reinterpret_cast<const char *>(osc + 28), click["idempotencyKey"]));
  assert(!strcmp(reinterpret_cast<const char *>(osc + 60), click["transmitterId"]));
  assert(!strcmp(reinterpret_cast<const char *>(osc + 76), press.name));
  uint8_t direct[160];
  assert(output_codec::cueOsc("/clikka/next", 1, press, direct, sizeof(direct)) == n);
  assert(!memcmp(osc, direct, n));
  // Reconnecting changes the relay sequence independently of the physical press.
  encodeClick(99);
  assert(click["idempotencyKey"] == "aabbccddeeff:83af291b:00000412");
  ++press.sequence;
  encodeClick(100);
  assert(click["idempotencyKey"] == "aabbccddeeff:83af291b:00000413");
  press.direction = radio_broadcast::Previous;
  press.boot = press.sequence = UINT32_MAX;
  encodeClick(UINT32_MAX);
  assert(click["button"] == "previous" && click["idempotencyKey"] == "aabbccddeeff:ffffffff:ffffffff");
  n = output_codec::cueOsc("/clikka/previous/key", 0, press, osc, sizeof(osc));
  assert(n == 60 && !strcmp(reinterpret_cast<const char *>(osc + 28), click["idempotencyKey"]));
  n = output_codec::cueOsc("/clikka/previous", 1, press, osc, sizeof(osc));
  assert(n && !strcmp(reinterpret_cast<const char *>(osc), "/clikka/previous/key"));
  assert(!strcmp(reinterpret_cast<const char *>(osc + 32), click["idempotencyKey"]));
  assert(!output_codec::cloudClick(press, 1, 1800000000000LL, message, 32));
  press.direction = radio_broadcast::Beacon;
  assert(!output_codec::cloudClick(press, 1, 1800000000000LL, message, sizeof(message)));
  assert(!output_codec::cueOsc("/clikka/next", 1, press, osc, sizeof(osc)));
}

int main() {
  testClickIdentity();
  // Exercise the actual sequence + wire codecs against two independent destinations.
  int sockets[2]; uint16_t ports[2];
  for (int i=0;i<2;++i) {
    sockets[i]=socket(AF_INET,SOCK_DGRAM,0);assert(sockets[i]>=0);
    sockaddr_in local{};local.sin_family=AF_INET;local.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
    assert(bind(sockets[i],reinterpret_cast<sockaddr*>(&local),sizeof(local))==0);
    socklen_t length=sizeof(local);assert(getsockname(sockets[i],reinterpret_cast<sockaddr*>(&local),&length)==0);
    ports[i]=ntohs(local.sin_port);
    timeval timeout{1,0};setsockopt(sockets[i],SOL_SOCKET,SO_RCVTIMEO,&timeout,sizeof(timeout));
  }
  JsonDocument document;
  auto list=document.to<JsonArray>();
  auto disabled=list.add<JsonObject>();disabled["enabled"]=false;disabled["type"]="skip";
  auto cloud=list.add<JsonObject>();cloud["enabled"]=true;cloud["type"]="cloud";
  for(int i=0;i<2;++i){auto a=list.add<JsonObject>();a["enabled"]=true;a["type"]="osc_udp";a["port"]=ports[i];a["osc"]=i?"/second":"/first";a["midi"]["value"]=42+i;}
  ActionSequence sequence;
  auto ready=[](JsonObjectConst){return true;};
  std::vector<uint16_t> destinations;
  auto submit=[&](JsonObjectConst a, Ticket) {
    if(a["type"]=="cloud")return Result::Rejected;
    assert(a["type"]=="osc_udp");
    uint8_t bytes[160];size_t size=output_codec::osc(a["osc"],a["midi"]["value"],bytes,sizeof(bytes));
    destinations.push_back(a["port"]);
    socket_output::Sender sender;
    auto result=sender.poll(false,htonl(INADDR_LOOPBACK),a["port"],bytes,size,[](void*){return true;},nullptr);
    assert(result==socket_output::Result::Sent);
    return Result::Sent;
  };
  assert(sequence.start(list,100,7)==Result::Pending);
  for(int i=0;i<6;++i)sequence.poll(101+i,7,false,submit,ready);
  Result result;
  assert(sequence.takeResult(result)&&result==Result::Unknown); // Failure wasn't hidden by success.
  assert(destinations.size()==2&&destinations[0]==ports[0]&&destinations[1]==ports[1]);
  for(int i=0;i<2;++i) {
    uint8_t received[160],expected[160];
    size_t n=output_codec::osc(i?"/second":"/first",42+i,expected,sizeof(expected));
    assert(recv(sockets[i],received,sizeof(received),0)==ssize_t(n));
    assert(!memcmp(received,expected,n));close(sockets[i]);
  }
  // The slowest destinations come first in the profile. Every ready route
  // starts on the same poll, in stable priority order.
  list.clear();
  for (auto type : {"tcp", "cloud", "ble_midi", "lora", "ble_keyboard", "udp"}) {
    auto a = list.add<JsonObject>();
    a["type"] = type;
    a["enabled"] = true;
  }
  std::vector<Ticket> pending;
  std::vector<std::string> calls;
  auto dispatch = [&](JsonObjectConst a, Ticket ticket) {
    calls.emplace_back(a["type"].as<const char *>());
    if (a["type"] == "lora") return Result::Sent;
    if (a["type"] == "ble_keyboard" || a["type"] == "ble_midi") return Result::Submitted;
    pending.push_back(ticket);
    return Result::Pending;
  };
  const std::vector<std::string> order{"lora", "ble_midi", "ble_keyboard", "tcp", "cloud", "udp"};
  assert(sequence.start(list, 200, 7) == Result::Pending);
  sequence.poll(200, 7, false, dispatch, ready);
  assert(calls == order && pending.size() == 3);
  sequence.complete({pending[2], Result::Sent});
  sequence.complete({pending[0], Result::Sent});
  sequence.poll(201, 7, false, dispatch, ready);
  assert(sequence.busy() && calls == order);

  // Even before timeout a new click wins. An old Cloud reply and a duplicate
  // socket result must not complete the new click or overwrite its outcome.
  calls.clear();
  assert(sequence.start(list, 300, 7) == Result::Pending);
  sequence.poll(300, 7, false, dispatch, ready);
  assert(calls == order && pending.size() == 6);
  sequence.complete({pending[1], Result::Rejected});
  sequence.complete({pending[5], Result::Sent});
  sequence.complete({pending[5], Result::Rejected});
  sequence.complete({pending[3], Result::Sent});
  sequence.poll(301, 7, false, dispatch, ready);
  assert(sequence.busy());
  sequence.complete({pending[4], Result::Submitted});
  sequence.poll(302, 7, false, dispatch, ready);
  assert(sequence.takeResult(result) && result == Result::Submitted);

  // A busy radio and a stuck key release must not stall MIDI or Wi-Fi.
  calls.clear();
  pending.clear();
  assert(sequence.start(list, 400, 7) == Result::Pending);
  sequence.poll(400, 7, false, dispatch, [](JsonObjectConst action) {
    return action["type"] != "lora" && action["type"] != "ble_keyboard";
  });
  assert((calls == std::vector<std::string>{"ble_midi", "tcp", "cloud", "udp"}));
  for (auto ticket : pending) sequence.complete({ticket, Result::Sent});
  sequence.poll(500, 7, false, dispatch, ready);
  assert(calls.size() == 5 && calls.back() == "lora");
  assert(sequence.takeResult(result) && result == Result::Unknown);

  // Releases still gate repeated key presses on their own route.
  list.clear();
  for (int i = 0; i < 2; ++i) {
    auto a = list.add<JsonObject>();
    a["type"] = "ble_keyboard";
    a["enabled"] = true;
  }
  calls.clear();
  assert(sequence.start(list, 600, 7) == Result::Pending);
  sequence.poll(600, 7, false, dispatch, [&](JsonObjectConst) { return calls.empty(); });
  assert(calls.size() == 1 && sequence.busy());
  sequence.poll(630, 7, false, dispatch, ready);
  assert(calls.size() == 2 && sequence.takeResult(result) && result == Result::Submitted);

  // All eight destinations may be in flight. Deadlines use unsigned elapsed
  // time across rollover, and neither pause nor reconfiguration can revive a cue.
  list.clear();
  for (int i = 0; i < 8; ++i) {
    auto a = list.add<JsonObject>();
    a["type"] = "osc_udp";
    a["enabled"] = true;
  }
  static_assert(output_safety::ClickTimeoutMs < 200);
  for (int scenario = 0; scenario < 3; ++scenario) {
    const uint32_t start = UINT32_MAX - 50;
    pending.clear();
    assert(sequence.start(list, start, 7) == Result::Pending);
    sequence.poll(start, 7, false, dispatch, ready);
    assert(pending.size() == 8);
    sequence.poll(start + (scenario == 0 ? output_safety::ClickTimeoutMs : 1),
                  scenario == 1 ? 8 : 7, scenario == 2, dispatch, ready);
    sequence.complete({pending.front(), Result::Sent});
    assert(!sequence.busy() && sequence.takeResult(result) && result == Result::Unknown);
    assert(sequence.start(list, start + 200, 7) == Result::Pending);
    sequence.poll(start + 200, 7, false, dispatch, ready);
    assert(pending.size() == 16);
  }
  puts("Actions: LoRa priority, parallel routes, rapid clicks, late results, releases and deadlines passed");
}
