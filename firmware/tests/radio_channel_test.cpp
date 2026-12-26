#include "radio_channel.h"
#include "radio_broadcast.h"
#include <cassert>

int main() {
  using radio_channel::Channel;
  const Channel original{false, 7}, balanced{true, 7}, longRange{true, 12};
  assert(original.frequencyMHz() == 917.0f);
  assert(balanced.frequencyMHz() == 869.525f);
  assert(longRange.frequencyMHz() == balanced.frequencyMHz());
  assert(original != balanced && balanced != longRange);
  assert(!(balanced != Channel{true, 7}));
  assert(original.beaconIntervalMs(0) == 10000);
  assert(balanced.beaconIntervalMs(1999) == 11999);
  assert(longRange.beaconIntervalMs(1999) < radio_broadcast::RecentMs);

  radio_channel::Airtime airtime;
  assert(airtime.reserve(59000, 1000));
  assert(airtime.reserve(60000, 359000));
  assert(!airtime.reserve(60001, 1));
  assert(!airtime.reserve(3600000, 1)); // Partial first minute still counts.
  assert(airtime.reserve(3660000, 1000));
  assert(!airtime.reserve(3660000, 1));
  assert(airtime.reserve(3720000, 359000));
  assert(airtime.reserve(1ULL << 32, 360000)); // Long idle, past millis() wrap.
  assert(!airtime.reserve((1ULL << 32) + 1, 1));

  // A full hour of SF12 discovery, including conservative scheduling margin.
  radio_channel::Airtime discovery;
  for (uint32_t ms = 0; ms < 3600000; ms += longRange.beaconIntervalMs(0)) {
    assert(discovery.reserve(ms, 2700));
  }
  assert(discovery.reserve(3600000, 2700)); // Still room for a click.
}
