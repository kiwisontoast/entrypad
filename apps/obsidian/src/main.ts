import { LANGUAGE } from "@entrypad/markdown";
import { MarkdownRenderChild, Plugin } from "obsidian";
import type { MarkdownPostProcessorContext } from "obsidian";
import { mountBlock } from "./block.js";
import { registerPacks } from "./packs.js";

/**
 * Ties one drawn block to Obsidian's lifecycle: Obsidian unloads it when the
 * block is re-rendered (the note changed), the note is closed or the
 * section is scrolled away and dropped, and the plugin unmounts React then.
 */
export class EntrypadBlockChild extends MarkdownRenderChild {
  private teardown: (() => void) | undefined;

  constructor(
    containerEl: HTMLElement,
    private readonly source: string,
    private readonly live: Set<EntrypadBlockChild>,
  ) {
    super(containerEl);
  }

  override onload(): void {
    this.teardown = mountBlock(this.source, this.containerEl);
    this.live.add(this);
  }

  override onunload(): void {
    this.teardown?.();
    this.teardown = undefined;
    this.live.delete(this);
  }
}

export default class EntrypadPlugin extends Plugin {
  /** Every block drawn and not yet unloaded, so turning the plugin off clears them all. */
  private readonly live = new Set<EntrypadBlockChild>();

  override async onload(): Promise<void> {
    registerPacks();
    this.registerMarkdownCodeBlockProcessor(LANGUAGE, (source, el, ctx) => this.draw(source, el, ctx));
  }

  /** The code block processor: draws `source` into `el` and hands its lifecycle to Obsidian. */
  draw(source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
    ctx.addChild(new EntrypadBlockChild(el, source, this.live));
  }

  override onunload(): void {
    // Obsidian re-renders open notes without the processor once the plugin
    // is off; unmount any React roots it has not unloaded yet.
    for (const child of [...this.live]) child.unload();
  }
}
