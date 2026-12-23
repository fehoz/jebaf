#!/usr/bin/env node
// jebaf: watch console output on stdin and trigger follow-up commands.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

export function loadRules(json) {
  const list = JSON.parse(json);
  if (!Array.isArray(list) || !list.length) throw new Error("rules file must be a non-empty JSON array");
  return list.map((rule, i) => {
    if (typeof rule.match !== "string" || typeof rule.run !== "string") throw new Error(`rule ${i + 1} needs "match" and "run" strings`);
    return {
      name: rule.name ?? `rule${i + 1}`, pattern: new RegExp(rule.match, rule.flags?.replace(/[gy]/g, "") ?? ""),
      run: rule.run, once: Boolean(rule.once), cooldown: Number(rule.cooldown ?? 0) * 1000,
      fired: 0, last: -Infinity,
    };
  });
}

export function due(rule, line, now) {
  const match = rule.pattern.exec(line);
  if (!match || (rule.once && rule.fired) || now - rule.last < rule.cooldown) return null;
  rule.fired += 1;
  rule.last = now;
  return match;
}

// Captured text is passed as environment variables, never pasted into the command.
function captureEnv(match, line) {
  const env = { ...process.env, MATCH_LINE: line, MATCH_0: match[0] };
  match.slice(1).forEach((group, i) => { env[`MATCH_${i + 1}`] = group ?? ""; });
  for (const [key, value] of Object.entries(match.groups ?? {})) env[`MATCH_${key.toUpperCase()}`] = value ?? "";
  return env;
}

async function main() {
  const { values } = parseArgs({
    options: { rules: { type: "string", short: "r" }, exec: { type: "boolean" }, quiet: { type: "boolean", short: "q" } },
  });
  if (!values.rules) throw new Error("usage: some-command | onoutput.mjs -r rules.json [--exec] [-q]");
  const rules = loadRules(readFileSync(values.rules, "utf8"));
  let queue = Promise.resolve(), failed = 0;
  const note = (msg) => process.stderr.write(`[onoutput] ${msg}\n`);
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (!values.quiet) process.stdout.write(line + "\n");
    for (const rule of rules) {
      const match = due(rule, line, Date.now());
      if (!match) continue;
      if (!values.exec) {
        const groups = match.slice(1).map((g, i) => `MATCH_${i + 1}=${JSON.stringify(g ?? "")}`).join(" ");
        note(`dry run: ${rule.name} would run: ${rule.run}${groups ? `  with ${groups}` : ""}`);
        continue;
      }
      queue = queue.then(() => new Promise((done) => {
        note(`${rule.name}: running`);
        const child = spawn(rule.run, { shell: true, stdio: ["ignore", "inherit", "inherit"], env: captureEnv(match, line) });
        child.on("error", (err) => { failed += 1; note(`${rule.name}: ${err.message}`); done(); });
        child.on("close", (code) => {
          if (code !== 0) { failed += 1; note(`${rule.name}: exit ${code}`); }
          done();
        });
      }));
    }
  }
  await queue;
  process.exitCode = failed ? 1 : 0;
}

main().catch((err) => { console.error(`onoutput: ${err.message}`); process.exitCode = 2; });
