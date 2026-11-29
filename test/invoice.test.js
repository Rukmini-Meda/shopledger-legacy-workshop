const assert = require('node:assert/strict');
const test = require('node:test');
const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');
const reports = require('../lib/reports');

function billedOrder() {
  const items = [
    { id: 1, name: 'Rice', hsn: '1006', price: 500, qty: 2 },
    { id: 2, name: 'Ghee', hsn: '0405', price: 1000, qty: 1 }
  ];
  const coupon = 'SAVE10';
  const totals = pricing.computeTotals(items, coupon);
  return {
    id: 1001,
    date: '15/08/2021',
    customer: 'Walk-in',
    paymentMode: 'cash',
    status: 'completed',
    items,
    coupon,
    subtotal: totals.subtotal,
    discount: totals.discount,
    tax: totals.tax,
    total: totals.total
  };
}

test('checkout caps the coupon and applies HSN GST after the line discounts', () => {
  const order = billedOrder();
  const totals = pricing.computeTotals(order.items, order.coupon);

  assert.deepEqual(
    totals.lines.map(({ discount, taxable, gstPercent, tax }) => ({
      discount, taxable, gstPercent, tax
    })),
    [
      { discount: 75, taxable: 925, gstPercent: 5, tax: 46.25 },
      { discount: 75, taxable: 925, gstPercent: 12, tax: 111 }
    ]
  );
  assert.deepEqual(
    [order.subtotal, order.discount, order.tax, order.total],
    [2000, 150, 157.25, 2007.25]
  );
  assert.deepEqual([totals.cgst, totals.sgst], [78.63, 78.62]);
});

test('printable invoice shows the billed total and checkout GST breakdown', () => {
  const order = billedOrder();
  const figures = invoice.computeInvoiceFigures(order);

  assert.equal(figures.total, order.total);
  assert.equal(figures.tax, order.tax);
  assert.equal(figures.discount, order.discount);
  assert.deepEqual([figures.cgst, figures.sgst], [78.63, 78.62]);
  assert.deepEqual(
    figures.rows.map(({ gstPercent, lineTax }) => [gstPercent, lineTax]),
    [[5, 46.25], [12, 111]]
  );
});

test('printed invoice shows HSN rates, post-discount GST, and the billed total', () => {
  const order = billedOrder();
  const html = invoice.render(order);
  const rows = html.match(/<tbody>([\s\S]*?)<\/tbody>/)[1].split('</tr>');
  assert.match(rows[0], /1006<\/td>.*5%<\/td><td class="r">[^<]*46\.25<\/td>/);
  assert.match(rows[1], /0405<\/td>.*12%<\/td><td class="r">[^<]*111\.00<\/td>/);
  assert.match(html, /CGST \+ SGST \(Total GST\)<\/td><td class="r">[^<]*157\.25<\/td>/);
  assert.match(html, /Invoice Total<\/td><td class="r">[^<]*2007\.25<\/td>/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
});

test('an HSN-only order without a coupon uses the same GST at checkout and on the invoice', () => {
  const items = [{ id: 1, name: 'Rice', hsn: '1006', price: 100, qty: 1 }];
  const checkout = pricing.computeTotals(items, '');
  const printed = invoice.computeInvoiceFigures({ items, coupon: '' });

  assert.deepEqual([checkout.tax, checkout.total], [5, 105]);
  assert.deepEqual([printed.tax, printed.total], [5, 105]);
});

test('GST reconciliation matches a saved checkout order', () => {
  const reconciliation = reports.getGstReconciliation({ orders: [billedOrder()] });

  assert.equal(reconciliation.totalChecked, 1);
  assert.equal(reconciliation.mismatchCount, 0);
  assert.equal(reconciliation.totalDelta, 0);
  assert.deepEqual(reconciliation.rows, [{
    orderId: 1001,
    date: '15/08/2021',
    customer: 'Walk-in',
    coupon: 'SAVE10',
    ledgerSubtotal: 2000,
    ledgerDiscount: 150,
    ledgerTax: 157.25,
    ledgerTotal: 2007.25,
    invoiceDiscount: 150,
    invoiceTax: 157.25,
    invoiceTotal: 2007.25,
    delta: 0,
    matched: true
  }]);
});

test('GST reconciliation still reports differences from historical saved figures', () => {
  const order = { ...billedOrder(), tax: 160, total: 2010 };
  const reconciliation = reports.getGstReconciliation({ orders: [order] });

  assert.equal(reconciliation.mismatchCount, 1);
  assert.equal(reconciliation.totalDelta, 2.75);
  assert.match(invoice.render(order), /Accountant Reconciliation Notice/);
});
