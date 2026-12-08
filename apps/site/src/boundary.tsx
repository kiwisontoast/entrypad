import { Component } from "react";
import type { ReactNode } from "react";

interface Props {
  /** Drawn in place of the children once they have failed. */
  fallback: ReactNode;
  /** When any of these change, the children are drawn again: a new text may not fail. */
  resetKeys: readonly unknown[];
  children: ReactNode;
}

interface State {
  failed: boolean;
  keys: readonly unknown[];
}

const changed = (a: readonly unknown[], b: readonly unknown[]) => a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));

/**
 * Keeps a failure in one part of a page to that part. When a component
 * throws while drawing, React removes everything up to the nearest boundary
 * like this one, so without one the whole page goes blank. React reports the
 * error to the console itself.
 */
export class Boundary extends Component<Props, State> {
  override state: State = { failed: false, keys: this.props.resetKeys };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return changed(props.resetKeys, state.keys) ? { failed: false, keys: props.resetKeys } : null;
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
