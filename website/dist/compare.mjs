// The complete table stays available without JavaScript. On smaller screens,
// keep the row labels and Clikka visible alongside the selected alternative.
const table = document.querySelector('#compare table');
const picker = document.querySelector('#compare-product');
for (const header of [...table.tHead.rows[0].cells].slice(2)) {
  picker.add(new Option(header.textContent, header.cellIndex));
}

function compareProduct() {
  const selected = Number(picker.value);
  for (const row of table.rows) {
    for (const cell of row.cells) {
      cell.classList.toggle('compare-other', cell.cellIndex > 1 && cell.cellIndex !== selected);
    }
  }
}

picker.addEventListener('change', compareProduct);
compareProduct();
table.classList.add('compare-ready');
picker.parentElement.hidden = false;
