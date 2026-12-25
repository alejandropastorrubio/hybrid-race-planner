// A small XML reader for watch files (TCX, GPX).
// Browsers have DOMParser, but tests run in Node, which does not. This reader
// covers what watch exports use: elements, attributes, text, CDATA, comments,
// processing instructions and the five named entities plus numeric ones.
// It does not read DTDs. Entities it does not know stay in the text as written.

/** One element. Names keep their namespace prefix; use `localName` to compare. */
export interface XmlElement {
  name: string;
  attributes: Record<string, string>;
  children: XmlElement[];
  /** Text directly inside this element, entities decoded, not trimmed. */
  text: string;
}

/** Thrown when the text is not well-formed XML. */
export class XmlError extends Error {
  constructor(
    message: string,
    /** True when the text stops before the document does, as in a file cut short. */
    readonly truncated = false,
  ) {
    super(message);
    this.name = "XmlError";
  }
}

/**
 * The text of an XML file. UTF-8 is tried first: text in another encoding is
 * almost never valid UTF-8 by accident, and some tools declare an encoding
 * they do not use. If that fails, the encoding declared in the first line is
 * used. NUL bytes and blanks after the end are padding and are dropped.
 * Throws XmlError when neither encoding fits.
 */
export function readXmlText(file: ArrayBuffer): string {
  let bytes = new Uint8Array(file);
  let end = bytes.length;
  while (end > 0 && (bytes[end - 1] as number) <= 0x20) end--;
  bytes = bytes.subarray(0, end);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Not UTF-8. The declaration itself is plain ASCII, so Latin-1 reads it.
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, 256));
    const declared = /^\s*<\?xml\b[^>]*?\bencoding\s*=\s*["']([^"']+)["']/.exec(head)?.[1];
    try {
      if (declared) return new TextDecoder(declared, { fatal: true }).decode(bytes);
    } catch {
      // Unknown encoding, or not this one either.
    }
    throw new XmlError("The file is not readable text.");
  }
}

/** True when the text has an opening tag with this local name, even if the rest is broken. */
export function hasOpeningTag(text: string, name: string): boolean {
  return new RegExp(`<([\\w.-]+:)?${name}[\\s>]`).test(text);
}

/** The same for a file that cannot be read as text. Tags are plain ASCII, so Latin-1 finds them. */
export function hasOpeningTagInBytes(file: ArrayBuffer, name: string): boolean {
  return hasOpeningTag(new TextDecoder("latin1").decode(file), name);
}

const NAMED_ENTITIES: Record<string, string> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};

/**
 * Replaces the entities this reader knows. Anything else that starts with "&"
 * stays as it is: some tools write names such as "Run & lift" without escaping
 * them, and that is no reason to refuse the whole race.
 */
function decodeEntities(raw: string): string {
  return raw.replace(
    /&(?:(lt|gt|amp|quot|apos)|#x([0-9a-fA-F]+)|#([0-9]+));/g,
    (match, name?: string, hex?: string, decimal?: string) => {
      if (name !== undefined) return NAMED_ENTITIES[name] ?? match;
      const code = hex !== undefined ? parseInt(hex, 16) : parseInt(decimal ?? "", 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    },
  );
}

const NAME = /^[A-Za-z_][\w.:-]*/;
const ATTRIBUTE = /\s*([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

function parseAttributes(source: string, offset: number): Record<string, string> {
  // No prototype, so names such as "constructor" are ordinary keys.
  const attributes: Record<string, string> = Object.create(null) as Record<string, string>;
  let position = 0;
  while (position < source.length) {
    if (/^\s*$/.test(source.slice(position))) break;
    ATTRIBUTE.lastIndex = position;
    const match = ATTRIBUTE.exec(source);
    if (!match) throw new XmlError(`Malformed attribute near character ${offset + position}.`);
    const name = match[1] ?? "";
    if (Object.hasOwn(attributes, name)) throw new XmlError(`Repeated attribute "${name}" near character ${offset}.`);
    attributes[name] = decodeEntities(match[2] ?? match[3] ?? "");
    position = ATTRIBUTE.lastIndex;
  }
  return attributes;
}

/** Parses a whole document and returns its root element. Throws XmlError. */
export function parseXml(source: string): XmlElement {
  const stack: XmlElement[] = [];
  let root: XmlElement | undefined;
  let position = 0;

  const appendText = (text: string, at: number) => {
    const parent = stack[stack.length - 1];
    if (parent) {
      parent.text += text;
    } else if (text.trim() !== "") {
      throw new XmlError(`Text outside the root element near character ${at}.`);
    }
  };

  const skipPast = (terminator: string, what: string): number => {
    const end = source.indexOf(terminator, position);
    if (end === -1) throw new XmlError(`Unclosed ${what} starting at character ${position}.`, true);
    return end + terminator.length;
  };

  while (position < source.length) {
    const lt = source.indexOf("<", position);
    if (lt === -1) {
      // Text left inside an open element means the file was cut short, which is reported below.
      if (stack.length === 0) appendText(source.slice(position), position);
      break;
    }
    if (lt > position) appendText(decodeEntities(source.slice(position, lt)), position);
    position = lt;

    if (source.startsWith("<!--", position)) {
      position = skipPast("-->", "comment");
    } else if (source.startsWith("<![CDATA[", position)) {
      const end = skipPast("]]>", "CDATA section");
      appendText(source.slice(position + 9, end - 3), position);
      position = end;
    } else if (source.startsWith("<?", position)) {
      position = skipPast("?>", "processing instruction");
    } else if (source.startsWith("<!DOCTYPE", position)) {
      if (root || stack.length > 0) throw new XmlError(`Misplaced DOCTYPE at character ${position}.`);
      const end = source.indexOf(">", position);
      const subset = source.indexOf("[", position);
      if (subset !== -1 && (end === -1 || subset < end)) {
        throw new XmlError("Documents with an internal DTD are not supported.");
      }
      position = skipPast(">", "DOCTYPE");
    } else if (source.startsWith("</", position)) {
      const end = skipPast(">", "closing tag");
      const name = source.slice(position + 2, end - 1).trim();
      const open = stack.pop();
      if (!open) throw new XmlError(`Closing tag </${name}> with no opening tag at character ${position}.`);
      if (open.name !== name) {
        throw new XmlError(`Expected </${open.name}> but found </${name}> at character ${position}.`);
      }
      position = end;
    } else {
      const end = findTagEnd(source, position);
      const selfClosing = source[end - 2] === "/";
      const inner = source.slice(position + 1, selfClosing ? end - 2 : end - 1);
      const nameMatch = NAME.exec(inner);
      if (!nameMatch) throw new XmlError(`Malformed tag at character ${position}.`);
      const name = nameMatch[0];
      const element: XmlElement = {
        name,
        attributes: parseAttributes(inner.slice(name.length), position + 1 + name.length),
        children: [],
        text: "",
      };
      const parent = stack[stack.length - 1];
      if (parent) {
        parent.children.push(element);
      } else if (root) {
        throw new XmlError(`A second root element starts at character ${position}.`);
      } else {
        root = element;
      }
      if (!selfClosing) stack.push(element);
      position = end;
    }
  }

  const unclosed = stack[stack.length - 1];
  if (unclosed) throw new XmlError(`The element <${unclosed.name}> is never closed.`, true);
  if (!root) throw new XmlError("The document has no root element.");
  return root;
}

/** Index just past the ">" that ends the tag starting at `start`, skipping quoted values. */
function findTagEnd(source: string, start: number): number {
  let quote: string | undefined;
  for (let i = start + 1; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === quote) quote = undefined;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === "<") {
      throw new XmlError(`Unclosed tag starting at character ${start}.`);
    } else if (c === ">") {
      return i + 1;
    }
  }
  throw new XmlError(`Unclosed tag starting at character ${start}.`, true);
}

/** The name without its namespace prefix: "ns3:TPX" becomes "TPX". */
export function localName(element: XmlElement): string {
  const colon = element.name.indexOf(":");
  return colon === -1 ? element.name : element.name.slice(colon + 1);
}

/** Direct children with this local name. */
export function childrenNamed(element: XmlElement, name: string): XmlElement[] {
  return element.children.filter((child) => localName(child) === name);
}

/** The first direct child with this local name. */
export function childNamed(element: XmlElement, name: string): XmlElement | undefined {
  return element.children.find((child) => localName(child) === name);
}

/** All descendants with this local name, in document order. */
export function descendantsNamed(element: XmlElement, name: string): XmlElement[] {
  const found: XmlElement[] = [];
  const pending: XmlElement[] = [...element.children].reverse();
  while (pending.length > 0) {
    const next = pending.pop() as XmlElement;
    if (localName(next) === name) found.push(next);
    for (let i = next.children.length - 1; i >= 0; i--) pending.push(next.children[i] as XmlElement);
  }
  return found;
}

/** Trimmed text of the element at this path of local names, or undefined. */
export function textAt(element: XmlElement, ...path: string[]): string | undefined {
  let current: XmlElement | undefined = element;
  for (const name of path) {
    current = current && childNamed(current, name);
  }
  return current?.text.trim();
}
