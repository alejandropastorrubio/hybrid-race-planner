import { describe, expect, it } from "vitest";
import { XmlError, childNamed, descendantsNamed, localName, parseXml, textAt } from "../src/parsers/xml";

describe("parseXml", () => {
  it("reads elements, attributes, text, CDATA and entities", () => {
    const root = parseXml(
      `<?xml version="1.0" encoding="UTF-8"?>
      <!-- a comment -->
      <a:root xmlns:a="urn:x" one="1" two='&quot;2&quot;'>
        <child>5 &lt; 6 &amp; &#65;&#x42;</child>
        <empty flag="yes"/>
        <data><![CDATA[<not a tag>]]></data>
      </a:root>`,
    );
    expect(root.name).toBe("a:root");
    expect(localName(root)).toBe("root");
    expect(root.attributes).toEqual({ "xmlns:a": "urn:x", one: "1", two: '"2"' });
    expect(textAt(root, "child")).toBe("5 < 6 & AB");
    expect(childNamed(root, "empty")?.attributes.flag).toBe("yes");
    expect(childNamed(root, "empty")?.children).toEqual([]);
    expect(textAt(root, "data")).toBe("<not a tag>");
  });

  it("finds descendants in document order, ignoring prefixes", () => {
    const root = parseXml("<r><x:p>1</x:p><q><p>2<p>3</p></p></q><p>4</p></r>");
    expect(descendantsNamed(root, "p").map((p) => p.text)).toEqual(["1", "2", "3", "4"]);
  });

  it("accepts a quoted > inside an attribute and a DOCTYPE without a subset", () => {
    const root = parseXml('<!DOCTYPE r><r note="a > b"/>');
    expect(root.attributes.note).toBe("a > b");
  });

  it("treats attribute names such as constructor as ordinary names", () => {
    const root = parseXml('<r constructor="a" __proto__="b" toString="c"/>');
    expect(root.attributes.constructor).toBe("a");
    expect(Object.keys(root.attributes)).toEqual(["constructor", "__proto__", "toString"]);
  });

  it.each([
    ["Run & lift", "Run & lift"],
    ["a&nbsp;b &amp c", "a&nbsp;b &amp c"],
    ["&constructor; &#0; &#x110000; &#xZZ;", "&constructor; &#0; &#x110000; &#xZZ;"],
    ["&amp;lt; & &lt;", "&lt; & <"],
  ])("keeps what it cannot decode in %j", (written, read) => {
    const root = parseXml(`<a note="${written}">${written}</a>`);
    expect(root.text).toBe(read);
    expect(root.attributes.note).toBe(read);
  });

  it("handles deep nesting without recursion limits", () => {
    const depth = 20000;
    const root = parseXml("<n>".repeat(depth) + "</n>".repeat(depth));
    expect(descendantsNamed(root, "n")).toHaveLength(depth - 1);
  });

  it.each([
    ["", "no root element"],
    ["just text", "outside the root"],
    ["<a><b></a>", "Expected </b>"],
    ["<a>", "never closed"],
    ["</a>", "no opening tag"],
    ["<a/><b/>", "second root"],
    ["<a x=1/>", "Malformed attribute"],
    ['<a x="1" x="2"/>', "Repeated attribute"],
    ["<a><!-- open</a>", "Unclosed comment"],
    ['<a x="1"', "Unclosed tag"],
    ["<a><1/></a>", "Malformed tag"],
    ['<!DOCTYPE r [<!ENTITY e "x">]><r/>', "internal DTD"],
  ])("rejects %j", (source, message) => {
    expect(() => parseXml(source)).toThrow(XmlError);
    expect(() => parseXml(source)).toThrow(message);
  });

  it.each([
    ["<a>", true],
    ["<a><b>text &am", true],
    ["<a><b", true],
    ["<a><!-- open", true],
    ["<a><b></a>", false],
    ["<a <b/></a>", false],
    ["<a/>text", false],
    ["", false],
  ])("says whether %j was cut short: %s", (source, truncated) => {
    expect(() => parseXml(source)).toThrow(expect.objectContaining({ name: "XmlError", truncated }));
  });
});
