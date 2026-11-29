const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const runner = {};
vm.createContext(runner);
vm.runInContext(fs.readFileSync(path.join(__dirname, "regression.js"), "utf8"), runner);
runner.runRegressionTests((name, globals) => {
  const scope = vm.createContext(globals);
  vm.runInContext(fs.readFileSync(path.join(root, name), "utf8"), scope);
  return scope;
}).then(results => console.log(`PASS: ${results.length} regression checks\n${results.join("\n")}`))
  .catch(error => { console.error(error); process.exitCode = 1; });
