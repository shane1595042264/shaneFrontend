"use client";

import { Component, type ReactNode } from "react";

/** For what a page can do without: when it throws, it is gone and the page stays. */
export class OrNothing extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
