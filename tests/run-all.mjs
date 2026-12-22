/** 运行全部《借风》测试：node tests/run-all.mjs（纯 Node，无浏览器、无网络、无第三方依赖）。 */

import { createHarness } from './harness.mjs';

const h = createHarness();

for (const mod of ['./unit.test.mjs', './experiments.mjs', './render-geometry.test.mjs', './static.test.mjs']) {
  const loaded = await import(mod);
  loaded.register(h);
}

console.log('《借风》测试套件');
const result = await h.runAll();
process.exitCode = result.ok ? 0 : 1;
