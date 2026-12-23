// Native previews are drawn above the page. They stay hidden while anything at all needs to be in front of them.
const inFront = new Set<string>();

export function coverPreviews(by: string, covering: boolean): void {
  if (covering) inFront.add(by);
  else inFront.delete(by);
  void window.synapse.preview.hidden(inFront.size > 0);
}
