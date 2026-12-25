#include "../src/controls.h"

#include <cassert>
#include <initializer_list>
int main() {
  for (int key : {1, 2, 3}) {
    Controls c;
    assert(!c.update(0, key) && !c.update(45, key));  // held at reset
    assert(!c.update(55, 0) && !c.update(81, 0));
    assert(!c.idle(119999, false, false));
    assert(c.idle(120000, false, false));
    // RAM resumes with armed flag intact. First tap bounces.
    assert(!c.update(120001, key) && !c.update(120006, 0));
    assert(!c.update(120011, key) && !c.update(120035, key));
    assert(c.update(120036, key) == (key == 3 ? 0 : key));
    assert(!c.update(320000, key) && !c.idle(320000, false, false));
    assert(!c.update(320001, 0) && !c.update(320008, key) &&
           !c.update(320050, key));
    assert(!c.update(320051, 0) && !c.update(320078, 0));
    assert(!c.idle(500000, true, false));
    assert(!c.idle(700000, false, true));
    assert(c.idle(820000, false, false));
    assert(!c.update(820001, 1) && c.update(820027, 1) == 1);
    c.lastActivity = 0xfffffff0U;
    c.update(0xfffffff1U, 0);
    c.update(20, 0);
    assert(!c.idle(20, false, false) && c.idle(120000, false, false));
  }
}
