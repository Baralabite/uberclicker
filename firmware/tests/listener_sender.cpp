#include "output_codec.h"
#include "socket_output.h"
#include "output_safety.h"
#include <chrono>
#include <unistd.h>
#include <arpa/inet.h>
#include <stdlib.h>
#include <string.h>
static unsigned calls=0;
using Clock = std::chrono::steady_clock;
static auto start = Clock::now();
static bool allowed(void *p) {
  auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - start);
  return elapsed.count() < output_safety::SocketTimeoutMs && (p == nullptr || ++calls == 1);
}
int main(int argc,char **argv){
 if (argc != 3)
   return 2;
 bool cancel=!strcmp(argv[1],"cancel"),refused=!strcmp(argv[1],"refused");
 bool http=!strncmp(argv[1],"pro-",4);
 bool tcp=cancel||refused||http||!strcmp(argv[1],"tcp");uint8_t data[160];
 uint16_t port=atoi(argv[2]);
 size_t n=http?output_codec::propresenter(strcmp(argv[1],"pro-previous")!=0,"127.0.0.1",port,data,sizeof(data)):
   !strcmp(argv[1],"osc")?output_codec::osc("/next",100,data,sizeof(data)):output_codec::raw("next",tcp,data,sizeof(data));
 socket_output::Sender sender;
 socket_output::Result result;
 start = Clock::now();
 do {
   result = sender.poll(tcp, inet_addr("127.0.0.1"), port, data, n, allowed,
                        cancel ? &calls : nullptr, http);
   if (result == socket_output::Result::Pending) usleep(1000);
 } while (result == socket_output::Result::Pending);
 if (sender.busy() || Clock::now() - start >= std::chrono::milliseconds(200)) return 3;
 auto expected=cancel||refused||!strcmp(argv[1],"pro-reject")?socket_output::Result::Rejected:
   (!strcmp(argv[1],"pro-unknown")||!strcmp(argv[1],"pro-stall"))?socket_output::Result::Unknown:socket_output::Result::Sent;
 return result==expected?0:4;
}
