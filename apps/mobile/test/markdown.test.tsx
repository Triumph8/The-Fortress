/* The reply renderer: Markdown becomes native text elements (never HTML), links are shown with
   their address but not opened, reasoning is folded, and half-streamed input does not break. */
import { describe, expect, it } from "@jest/globals";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { Markdown, splitReasoning } from "../src/ui/Markdown.tsx";

describe("Markdown replies (iPhone)", () => {
  it("renders headings, emphasis, code, lists, quotes and tables as text", async () => {
    await render(<Markdown text={[
      "## Supplies", "", "Keep **water** and *salt*; avoid ~~glass~~. Use `jug-2`.", "",
      "1. Fill", "2. Seal", "   - check the lid", "", "> Cold is a teacher.", "",
      "| Item | Litres |", "|---|---|", "| Jug | 20 |", "", "```sh", "echo ice", "```",
    ].join("\n")} />);
    expect(screen.getByRole("header").props.children).toEqual(["Supplies"]);
    expect(screen.getByText("water").props.style).toMatchObject({ fontWeight: "700" });
    expect(screen.getByText("salt").props.style).toMatchObject({ fontStyle: "italic" });
    expect(screen.getByText("jug-2").props.style).toMatchObject({ fontFamily: "Menlo" });
    expect(screen.getByText("1.")).toBeTruthy();
    expect(screen.getByText("2.")).toBeTruthy();
    expect(screen.getByText("check the lid")).toBeTruthy();
    expect(screen.getByText("Cold is a teacher.")).toBeTruthy();
    expect(screen.getByLabelText("Table")).toBeTruthy();
    expect(screen.getByText("Litres")).toBeTruthy();
    expect(screen.getByText("echo ice")).toBeTruthy();
    expect(screen.getByLabelText("sh block")).toBeTruthy();
  });

  it("shows links with their address and does not make them tappable; markup is never interpreted", async () => {
    await render(<Markdown text={"See [the guide](https://example.org/ice) or https://example.org/x. <script>alert(1)</script> ![pic](https://example.org/p.png)"} />);
    expect(screen.getByText(" (https://example.org/ice)")).toBeTruthy();
    expect(screen.getByText("https://example.org/x")).toBeTruthy();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeTruthy();
    expect(screen.queryAllByRole("image")).toHaveLength(0);
    expect(screen.getByText(" (https://example.org/p.png)")).toBeTruthy(); // an image is shown as its address, never loaded
  });

  it("folds reasoning, including unfinished reasoning while streaming", async () => {
    expect(splitReasoning("<think>pondering").thinking).toBe(true);
    await render(<Markdown text={"<think>weigh the options</think>The answer is **42**."} />);
    expect(screen.queryByText("weigh the options")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: /Reasoning/ }));
    expect(screen.getByText("weigh the options")).toBeTruthy();
    expect(screen.getByText("42")).toBeTruthy();
  });

  it("copes with half-streamed input", async () => {
    await render(<Markdown text={"```js\nconst a = 1"} />);
    expect(screen.getByText("const a = 1")).toBeTruthy();
    await render(<Markdown text={"**bold without end"} />);
    expect(screen.getByText("**bold without end")).toBeTruthy();
  });
});
