/** Resolve the retired iPhone shortcut without changing stored settings or session history. */
export function iosSelection(selection) {
  if (selection?.provider !== 'ios-claude' || selection.model !== 'claude-code') return selection
  return { provider: 'anthropic', model: 'claude-sonnet-4-6' }
}
