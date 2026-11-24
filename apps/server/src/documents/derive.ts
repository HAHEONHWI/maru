import * as Y from "yjs";
import { deriveCollection } from "./collections.js";
import { deriveBody } from "./derive-body.js";
import { deriveProps } from "./derive-props.js";
import { deriveTitle } from "./derive-title.js";

/**
 * Columns stored on the document row. Each column is one function in its own file.
 * Link rows, media rows, and the search index are written by the store from
 * this result; they are not columns of the row.
 */
export interface Derived {
  readonly title: string;
  readonly body: string;
  readonly props: string;
  readonly schema: string | null;
  readonly views: string | null;
}

export function deriveDocument(doc: Y.Doc): Derived {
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
