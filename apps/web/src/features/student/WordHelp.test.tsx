import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WordHelpCard, WordHelpText, wordHelpEntry } from "./WordHelp";

describe("word helper dictionary", () => {
  it("knows the season's hard words and nothing else", () => {
    expect(wordHelpEntry("propitiation")?.en).toContain("Jesus");
    expect(wordHelpEntry("Grace")?.es).toContain("regalo");
    expect(wordHelpEntry("shepherd")).toBeUndefined();
    expect(wordHelpEntry("by")).toBeUndefined();
  });

  it("marks only dictionary words, keeping punctuation and plain words untouched", () => {
    const onWord = vi.fn();
    render(<p><WordHelpText text="By grace, the wineskins burst; grace abounds." onWord={onWord} /></p>);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map(b => b.textContent)).toEqual(["grace", "wineskins", "grace"]);
    fireEvent.click(buttons[1]);
    expect(onWord).toHaveBeenCalledWith("wineskins", expect.objectContaining({ en: expect.stringContaining("animal skin") }));
  });

  it("the card shows the word, the plain definition, and the Spanish gloss", () => {
    render(<WordHelpCard word="leaven" entry={{ en: "Stuff put in bread dough to make it rise.", es: "Lo que se pone en la masa." }} onClose={() => {}} />);
    expect(screen.getByText("leaven")).toBeTruthy();
    expect(screen.getByText(/bread dough/)).toBeTruthy();
    expect(screen.getByText(/la masa/)).toBeTruthy();
  });
});
