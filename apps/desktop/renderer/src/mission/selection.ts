export type Selection =
  | { kind: 'agent' | 'event' | 'alert'; id: string }
  | { kind: 'edge'; from: string; to: string }
  | null;

export interface Selectable {
  selection: Selection;
  onSelect: (selection: Selection) => void;
  nameOf: (id: string) => string;
}

export const isSelected = (selection: Selection, kind: 'agent' | 'event' | 'alert', id: string) =>
  selection?.kind === kind && selection.id === id;
