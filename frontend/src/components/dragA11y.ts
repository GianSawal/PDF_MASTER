import type { UniqueIdentifier } from '@dnd-kit/core'

type Ev = { active: { id: UniqueIdentifier }; over: { id: UniqueIdentifier } | null }

/** Screen-reader text for a sortable list, using names and positions instead of internal IDs. */
export function dragA11y(items: { id: string; name: string }[], noun = 'file') {
  const name = (id: UniqueIdentifier) => items.find((e) => e.id === id)?.name ?? noun
  const pos = (id: UniqueIdentifier) => `position ${items.findIndex((e) => e.id === id) + 1} of ${items.length}`
  return {
    screenReaderInstructions: {
      draggable: `To reorder, press Space or Enter to pick up the ${noun}, use the arrow keys to move it, then press Space or Enter to drop it. Press Escape to cancel.`,
    },
    announcements: {
      onDragStart: ({ active }: Pick<Ev, 'active'>) => `Picked up ${name(active.id)}, ${pos(active.id)}.`,
      onDragOver: ({ active, over }: Ev) => (over ? `${name(active.id)} is over ${pos(over.id)}.` : `${name(active.id)} is not over a position.`),
      onDragEnd: ({ active, over }: Ev) => (over ? `Dropped ${name(active.id)} at ${pos(over.id)}.` : `Dropped ${name(active.id)}.`),
      onDragCancel: ({ active }: Pick<Ev, 'active'>) => `Cancelled. ${name(active.id)} stays at ${pos(active.id)}.`,
    },
  }
}
