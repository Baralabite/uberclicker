#include "../src/buttons.h"

#include <cassert>
int main() {
  for (unsigned i = 1; i <= 7; i++) {
    Buttons k;
    assert(!k.poll(0, i) && !k.poll(500, i));
    assert(!k.poll(502, 0) && !k.poll(530, 0));
    assert(!k.poll(540, i) && !k.poll(545, 0) && !k.poll(550, i));
    assert(!k.poll(569, i));
    assert(k.poll(570, i) == (i <= 2 ? i : 0));
    assert(!k.poll(7500, i) && !k.poll(7510, 1) && !k.poll(7550, 1));
    assert(!k.poll(7560, 0) && !k.poll(7581, 0));
    assert(!k.poll(0xfffffff6U, 2) && k.poll(12, 2) == 2);
  }
}
