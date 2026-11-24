import * as Y from "yjs";
import { deriveCollection } from "./collections.js";
import { deriveBody } from "./derive-body.js";
import { deriveProps } from "./derive-props.js";
import { deriveTitle } from "./derive-title.js";

/**
 * Columns this issue fills. Each column is one function in its own file, so a
 * later issue adds a file and one call here.
 */
export interface Derived {
  readonly title: string;
  readonly body: string;
  readonly props: string;
  readonly schema: string | null;
  readonly views: string | null;
}

export function deriveNote(doc: Y.Doc): Derived {
  const collection = deriveCollection(doc);
  return {
    title: deriveTitle(textOf(doc, "title")),
    body: deriveBody(textOf(doc, "body")),
    props: propsOf(doc),
    schema: collection.schema,
    views: collection.views,
  };
}

/**
 * A loaded document stores a top-level type as an untyped value until `get`
 * binds its constructor. Binding one that is already there does not write an
 * update. Binding a missing name would, so a missing name stays empty.
 */
function textOf(doc: Y.Doc, name: string): string {
  if (!doc.share.has(name)) return "";
  return doc.getText(name).toJSON();
}

function propsOf(doc: Y.Doc): string {
  if (!doc.share.has("props")) return "{}";
  return deriveProps(doc.getMap("props"));
}
