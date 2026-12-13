import {
  spawn,
  type ChildProcess,
  type ChildProcessByStdio,
  type SpawnOptions,
  type SpawnOptionsWithStdioTuple
} from "node:child_process";
import type { Readable, Writable } from "node:stream";

/**
 * 跨平台 spawn CLI：
 * Windows 没有 shebang 机制，`spawn("x.mjs")` 会直接报 EFTYPE（文件类型不可执行）。
 * Runner 的端到端测试用带 shebang 的假 CLI（POSIX 上由内核按 shebang 用 Node 执行），
 * 在 Windows 上必须用当前 Node 显式包装。真实场景里 PATH 解析出的可执行文件
 * （codebuddy / codex / muse 本体）在 POSIX 上行为完全不变。
 *
 * 重载签名镜像 node:child_process 的 spawn，按三个适配器实际使用的 stdio 组合
 * 保留流非空窄化，调用方的 readline / stderr 访问无需任何改动：
 * - codex / workbuddy: ["pipe","pipe","pipe"] → stdin/stdout/stderr 均非空
 * - muse: ["ignore","pipe","pipe"] → stdin 为 null，stdout/stderr 非空
 */
export function spawnCliProcess(
  binary: string,
  args: readonly string[],
  options: SpawnOptionsWithStdioTuple<"pipe", "pipe", "pipe">
): ChildProcessByStdio<Writable, Readable, Readable>;
export function spawnCliProcess(
  binary: string,
  args: readonly string[],
  options: SpawnOptionsWithStdioTuple<"ignore", "pipe", "pipe">
): ChildProcessByStdio<null, Readable, Readable>;
export function spawnCliProcess(binary: string, args: readonly string[], options?: SpawnOptions): ChildProcess;
export function spawnCliProcess(binary: string, args: readonly string[], options?: SpawnOptions): ChildProcess {
  const effectiveOptions: SpawnOptions = options ?? {};
  if (process.platform === "win32" && /\.(mjs|cjs|js)$/iu.test(binary)) {
    return spawn(process.execPath, [binary, ...args], effectiveOptions);
  }
  return spawn(binary, [...args], effectiveOptions);
}
