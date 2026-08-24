/**
 * @dsh-external/dsh-chat-jumper — 对话圆点导航。
 * 纯 UI 插件：host 侧无需额外逻辑，client 侧通过 shell.overlay 注入圆点导航。
 */
import type { Context } from 'cordis'

export const name = '@dsh-external/dsh-chat-jumper'

export function apply(_ctx: Context): void {
  // UI 逻辑全部在 src/client/index.ts（shell.overlay）。
}
