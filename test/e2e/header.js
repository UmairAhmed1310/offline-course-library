// T2.3a: some controls sit in a header panel. This opens the right one, if it is closed.
const PANEL = { imp: 'man', exp: 'man', bk: 'man', help: 'man', hist: 'prof', np: 'prof', pf: 'prof', addp: 'prof' };

export async function reveal(page, what) {
  const panel = PANEL[what];
  if (panel && await page.locator('#m-' + panel).isHidden()) await page.locator(`[data-a="menu"][data-id="${panel}"]`).click();
}
