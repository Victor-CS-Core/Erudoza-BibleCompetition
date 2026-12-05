import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GuestSampler } from "./GuestSampler";
import type { GuestSamplerData } from "../../api/guest";

const sampler: GuestSamplerData = {
  passage: {
    citation: "Psalm 23:1–3",
    translation: "King James Version (public domain)",
    label: "Demo passage — King James Version (public domain). Try each activity type; PBE uses the NKJV, which is why full passages stay inside signed-in Erudoza.",
    verses: [
      { citation: "Psalm 23:1", text: "The LORD is my shepherd; I shall not want." },
      { citation: "Psalm 23:2", text: "He maketh me to lie down in green pastures: he leadeth me beside the still waters." },
      { citation: "Psalm 23:3", text: "He restoreth my soul: he leadeth me in the paths of righteousness for his name's sake." },
    ],
  },
  cards: [
    {
      id: "demo-missingwords", sessionId: "demo", activityType: "MissingWords", citation: "Psalm 23:1",
      prompt: "The LORD is my ____; I shall not want.",
      tokens: [
        { display: "The", hidden: false, index: 0 }, { display: "LORD", hidden: false, index: 1 },
        { display: "is", hidden: false, index: 2 }, { display: "my", hidden: false, index: 3 },
        { display: "____", hidden: true, index: 4 }, { display: "I", hidden: false, index: 5 },
        { display: "shall", hidden: false, index: 6 }, { display: "not", hidden: false, index: 7 },
        { display: "want.", hidden: false, index: 8 },
      ],
      sequence: 1, total: 5, choices: null, answerText: "shepherd;", hiddenWords: ["shepherd;"],
    },
    {
      id: "demo-versebuilder", sessionId: "demo", activityType: "VerseBuilder", citation: "Psalm 23:1",
      prompt: "Build the verse in the correct order.",
      tokens: [
        { display: "I shall not want.", hidden: false, index: 0 },
        { display: "The LORD is my shepherd;", hidden: false, index: 1 },
      ],
      sequence: 2, total: 5, choices: null, answerText: "The LORD is my shepherd; I shall not want.", hiddenWords: null,
    },
    {
      id: "demo-referencematch", sessionId: "demo", activityType: "ReferenceMatch", citation: "Assigned passage",
      prompt: "The LORD is my shepherd; I shall not want.",
      tokens: [], sequence: 3, total: 5, choices: ["Psalm 23:2", "Psalm 23:1"],
      answerText: "Psalm 23:1", hiddenWords: null,
    },
    {
      id: "demo-whatcomesnext", sessionId: "demo", activityType: "WhatComesNext", citation: "Psalm 23:1",
      prompt: "What comes next after Psalm 23:1? Write the first 4 words of the next verse. The LORD is my shepherd; I shall not want.",
      tokens: [], sequence: 4, total: 5, choices: null, answerText: "He maketh me to", hiddenWords: null,
    },
    {
      id: "demo-truefalse", sessionId: "demo", activityType: "TrueFalse", citation: "Psalm 23:1",
      prompt: "According to Psalm 23:1, is this the beginning of the verse? The LORD is my",
      tokens: [], sequence: 5, total: 5, choices: null, answerText: "True", hiddenWords: null,
    },
  ],
};

describe("GuestSampler", () => {
  it("starts on the first activity card, with the demo labelling and KJV passage on the same screen", () => {
    render(<GuestSampler sampler={sampler} onFinish={vi.fn()} />);
    expect(screen.getByTestId("sampler-demo-label")).toHaveTextContent(/Demo passage — King James Version \(public domain\)/);
    expect(screen.getByTestId("sampler-demo-label")).toHaveTextContent(/PBE uses the NKJV/);
    expect(screen.getByTestId("sampler-passage")).toHaveTextContent("The LORD is my shepherd; I shall not want.");
    // No intro gate (KRONO-12): the first activity card is already playable.
    expect(screen.getByTestId("sampler-check")).toBeInTheDocument();
    expect(screen.getByTestId("sampler-activity-name")).toHaveTextContent("Fill in the Blank");
  });

  it("lets the guest skip the sampler from the first card", () => {
    const onFinish = vi.fn();
    render(<GuestSampler sampler={sampler} onFinish={onFinish} />);
    fireEvent.click(screen.getByTestId("sampler-skip"));
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith(false);
  });

  it("plays one card of each activity type, checking on the spot, then finishes", async () => {
    const onFinish = vi.fn();
    render(<GuestSampler sampler={sampler} onFinish={onFinish} />);

    // 1 — Fill in the Blank (MissingWordsInput)
    expect(await screen.findByTestId("sampler-activity-name")).toHaveTextContent("Fill in the Blank");
    fireEvent.change(screen.getByLabelText(/Blank 1 of 1/), { target: { value: "shepherd" } });
    fireEvent.click(screen.getByTestId("sampler-check"));
    expect(await screen.findByTestId("sampler-feedback")).toHaveTextContent(/that's it/i);
    // Skip stays available after checking, not only before it.
    expect(screen.getByTestId("sampler-skip")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("sampler-next"));

    // 2 — Verse Builder (VerseBuilderInput via ChallengeInput)
    expect(await screen.findByTestId("sampler-activity-name")).toHaveTextContent("Verse Builder");
    // The KJV label + full passage show on card 1 only — later cards go
    // straight to the activity (product audit: repeated preamble = friction).
    expect(screen.queryByTestId("sampler-demo-label")).not.toBeInTheDocument();
    expect(screen.queryByTestId("sampler-passage")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add The LORD is my shepherd;" }));
    fireEvent.click(screen.getByRole("button", { name: "Add I shall not want." }));
    fireEvent.click(screen.getByTestId("sampler-check"));
    expect(await screen.findByTestId("sampler-feedback")).toHaveTextContent(/that's it/i);
    fireEvent.click(screen.getByTestId("sampler-next"));

    // 3 — Reference Match (choice list)
    expect(await screen.findByTestId("sampler-activity-name")).toHaveTextContent("Reference Match");
    fireEvent.click(screen.getByLabelText("Psalm 23:1"));
    fireEvent.click(screen.getByTestId("sampler-check"));
    expect(await screen.findByTestId("sampler-feedback")).toHaveTextContent(/that's it/i);
    fireEvent.click(screen.getByTestId("sampler-next"));

    // 4 — What Comes Next (textarea)
    expect(await screen.findByTestId("sampler-activity-name")).toHaveTextContent("What Comes Next");
    fireEvent.change(screen.getByTestId("missing-words-answer"), { target: { value: "He maketh me to" } });
    fireEvent.click(screen.getByTestId("sampler-check"));
    expect(await screen.findByTestId("sampler-feedback")).toHaveTextContent(/that's it/i);
    fireEvent.click(screen.getByTestId("sampler-next"));

    // 5 — True/False
    expect(await screen.findByTestId("sampler-activity-name")).toHaveTextContent("True/False");
    fireEvent.click(screen.getByTestId("true-false-true"));
    fireEvent.click(screen.getByTestId("sampler-check"));
    expect(await screen.findByTestId("sampler-feedback")).toHaveTextContent(/that's it/i);
    fireEvent.click(screen.getByTestId("sampler-next"));
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith(true);
  });

  it("shows the right answer when a sampler answer misses", async () => {
    render(<GuestSampler sampler={sampler} onFinish={vi.fn()} />);
    expect(await screen.findByTestId("sampler-activity-name")).toHaveTextContent("Fill in the Blank");
    fireEvent.change(screen.getByLabelText(/Blank 1 of 1/), { target: { value: "pastor" } });
    fireEvent.click(screen.getByTestId("sampler-check"));
    expect(await screen.findByTestId("sampler-feedback")).toHaveTextContent(/not quite/i);
    expect(screen.getByTestId("sampler-feedback")).toHaveTextContent(/shepherd/i);
  });
});
