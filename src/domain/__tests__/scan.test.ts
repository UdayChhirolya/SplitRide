import { readFuel } from '../scan';

describe('readFuel', () => {
  it('reads a pump meter whose decimal points were lost', () => {
    // Sale 300.00, Volume 3.15, Rate 95.24 — dots missing on a seven-segment display
    expect(readFuel(['SALE', '30000', 'LITRE', '315', 'RATE', '9524'])).toMatchObject({ amount: 300, litres: 3.15, price: 95.24 });
  });

  it('reads a printed bill with labels', () => {
    const r = readFuel(['INDIAN OIL\nNozzle 2\nRate(Rs/L): 94.72\nVolume(L): 5.28\nAmount(Rs): 500.00\nDate 30/11/26 10:12']);
    expect(r).toMatchObject({ amount: 500, litres: 5.28, price: 94.72, sure: true });
  });

  it('fixes letters read in place of digits', () => {
    expect(readFuel(['Amount 2OO.OO', 'Vol 2.1l', 'Rate 94.72'])).toMatchObject({ amount: 200, price: 94.72 });
  });

  it('uses the known price when only the amount is visible', () => {
    expect(readFuel(['Amount 200'], 95)).toMatchObject({ amount: 200, litres: 2.11, price: 95, sure: false });
  });

  it('gives up on a photo with no numbers', () => {
    expect(readFuel(['HAVE A NICE DAY'])).toBeNull();
  });
});
