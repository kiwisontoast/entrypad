// A minimal stand-in for the parts of Obsidian's API the plugin uses. The
// `obsidian` package ships only types; the app supplies the classes at
// runtime. The lifecycle mirrors Obsidian's Component: load runs onload and
// loads children, unload unloads children first, then runs onunload.

export class Component {
  private loaded = false;
  private children: Component[] = [];

  load(): void {
    if (this.loaded) return;
    this.loaded = true;
    this.onload();
    for (const child of this.children) child.load();
  }
  onload(): void {}
  unload(): void {
    if (!this.loaded) return;
    this.loaded = false;
    for (const child of this.children.splice(0)) child.unload();
    this.onunload();
  }
  onunload(): void {}
  addChild<T extends Component>(child: T): T {
    this.children.push(child);
    if (this.loaded) child.load();
    return child;
  }
}

export class MarkdownRenderChild extends Component {
  constructor(public containerEl: HTMLElement) {
    super();
  }
}

type Processor = (source: string, el: HTMLElement, ctx: unknown) => void;

export class Plugin extends Component {
  /** The processors registered, by fence language, for the tests to call. */
  processors = new Map<string, Processor>();

  constructor(
    public app: unknown = {},
    public manifest: unknown = {},
  ) {
    super();
  }
  registerMarkdownCodeBlockProcessor(language: string, processor: Processor) {
    this.processors.set(language, processor);
    return processor;
  }
}

/**
 * A rendered section of a note, standing in for MarkdownPostProcessorContext:
 * Obsidian loads the children a processor adds, and unloads them when the
 * section is re-rendered or dropped.
 */
export class Section extends Component {
  docId = "doc";
  sourcePath = "Note.md";
  frontmatter = undefined;
  constructor() {
    super();
    this.load();
  }
  getSectionInfo() {
    return null;
  }
}
