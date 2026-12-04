import { Fragment } from "react";

// Paths break after a separator, either slash. Each folder name moves to the next line whole,
// so it splits at a hyphen or anywhere else only when it is longer than a line.
export function PathText({ text }: { text: string }) {
  return text.split(/(?<=[\\/])/).map((segment, index) => (
    // oxlint-disable-next-line react/no-array-index-key -- segments can repeat and never reorder
    <Fragment key={index}>
      <span className="inline-block">{segment}</span>
      <wbr />
    </Fragment>
  ));
}
