/** 极简测试收集器：无第三方依赖，供 tests/run-all.mjs 使用。 */
export function createHarness() {
  const queue = [];
  return {
    test(name, fn) {
      queue.push({ name, fn });
    },
    async runAll() {
      let pass = 0;
      let fail = 0;
      const failures = [];
      for (const item of queue) {
        try {
          await item.fn();
          pass += 1;
          console.log('  ok   ' + item.name);
        } catch (error) {
          fail += 1;
          failures.push({ name: item.name, error });
          console.log('  FAIL ' + item.name);
          const text = error && error.stack ? error.stack : String(error);
          console.log('       ' + text.split('\n').slice(0, 5).join('\n       '));
        }
      }
      console.log(`\n结果：${pass} 通过，${fail} 失败`);
      if (failures.length) {
        console.log('失败列表：');
        for (const f of failures) console.log(' - ' + f.name);
      }
      return { pass, fail, ok: fail === 0 };
    },
  };
}
