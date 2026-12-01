import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";

const mockFetch = jest.fn();

beforeEach(() => {
  mockFetch.mockReset();
  global.fetch = mockFetch;
});

function mockRoundHistory(data) {
  mockFetch.mockResolvedValue({
    ok: true,
    json: async () => data,
  });
}

test("renders every value from a nested result array", async () => {
  const values = [
    "6",
    "9",
    "4",
    "9",
    "9",
    "9",
    "8",
    "9",
    "7",
    "7",
    "6",
    "9",
    "9",
    "7",
    "9",
    "7",
    "9",
    "7",
    "7",
    "2",
    "9",
    "8",
    "7",
    "6",
    "8",
    "6",
    "7",
    "3",
    "9",
    "7",
    "9",
    "7",
    "8",
    "6",
    "7",
    "6",
    "8",
    "6",
    "8",
    "5",
    "9",
    "5",
    "8",
    "8",
    "9",
    "7",
    "8",
  ];

  mockRoundHistory({
    success: true,
    dateId: "2026-10-16",
    parsedSvgRounds: [values],
  });

  const { container } = render(<App />);

  expect(await screen.findByText("47 results")).toBeInTheDocument();
  expect(container.querySelectorAll(".result-tile")).toHaveLength(values.length);
  expect(container.querySelector(".result-tile .result-value")).toHaveTextContent(
    "6",
  );
  expect(container.querySelectorAll(".result-tile .result-value")[46]).toHaveTextContent(
    "8",
  );
});

test("renders saved coordinate history on the Baccarat board", async () => {
  mockRoundHistory({
    success: true,
    dateId: "2026-10-16",
    coordinateHistory: {
        found: true,
        count: 2,
        results: [
          {
            x: 0,
            y: 0,
            result: "Banker",
            value: "4",
            color: "#EC2024",
            markers: [],
          },
          {
            x: 1,
            y: 0,
            result: "Player",
            value: "8",
            color: "#2475D0",
            markers: [{ fill: "#EC2024", cx: "4", cy: "4", r: "2" }],
          },
        ],
    },
  });

  const { container } = render(<App />);

  expect(await screen.findByText("Baccarat road board")).toBeInTheDocument();
  expect(mockFetch).toHaveBeenCalledWith(
    "http://localhost:9000/round-history",
    { cache: "no-store" },
  );
  expect(screen.getByText("Banker · 1")).toBeInTheDocument();
  expect(screen.getByText("Player · 1")).toBeInTheDocument();
  expect(
    container.querySelectorAll(
      ".baccarat-grid:not(.baccarat-parity-grid) .baccarat-cell",
    ),
  ).toHaveLength(2);
  expect(
    container.querySelector(
      ".baccarat-grid:not(.baccarat-parity-grid)",
    ).style.gridTemplateColumns,
  ).toBe("repeat(2, 64px)");
  expect(container.querySelectorAll(".baccarat-value")[0]).toHaveTextContent(
    "4",
  );
  expect(container.querySelectorAll(".baccarat-marker")).toHaveLength(1);
});

test("shows source-value parity two columns to the right on the same row", async () => {
  mockRoundHistory({
    success: true,
    coordinateHistory: {
      found: true,
      count: 9,
      results: [
        { x: 0, y: 0, result: "Banker", value: "7", markers: [] },
        { x: 1, y: 0, result: "Player", value: "8", markers: [] },
        { x: 2, y: 0, result: "Banker", value: "8", markers: [] },
        { x: 3, y: 0, result: "Player", value: "7", markers: [] },
        { x: 4, y: 0, result: "Banker", value: "6", markers: [] },
        { x: 0, y: 1, result: "Player", value: "8", markers: [] },
        { x: 1, y: 1, result: "Banker", value: "7", markers: [] },
        { x: 2, y: 1, result: "Banker", value: "9", markers: [] },
        { x: 3, y: 1, result: "Player", value: "9", markers: [] },
      ],
    },
  });

  const { container } = render(<App />);

  expect(
    await screen.findByText("Baccarat Odd/Even road board"),
  ).toBeInTheDocument();
  expect(screen.getByText("Wins · 0")).toBeInTheDocument();
  expect(screen.getByText("Losses · 0")).toBeInTheDocument();
  expect(
    container.querySelector(".baccarat-parity-board").compareDocumentPosition(
      container.querySelector(".baccarat-board:not(.baccarat-parity-board)"),
    ) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    Array.from(
      container.querySelectorAll(".baccarat-parity-chip"),
      (chip) => ({
        cell: chip.closest(".baccarat-parity-cell").style.gridColumn,
        label: chip.textContent,
        parity: chip.classList.contains("odd")
          ? "odd"
          : chip.classList.contains("even")
            ? "even"
            : "unknown",
      }),
    ),
  ).toEqual([
    { cell: "3", label: "ODD", parity: "odd" },
    { cell: "4", label: "EVEN", parity: "even" },
    { cell: "5", label: "EVEN", parity: "even" },
    { cell: "3", label: "EVEN", parity: "even" },
    { cell: "4", label: "ODD", parity: "odd" },
  ]);
  expect(
    Array.from(
      container.querySelectorAll(".baccarat-outcome-chip"),
      (chip) => ({
        cell: chip.closest(".baccarat-parity-cell").style.gridColumn,
        row: chip.closest(".baccarat-parity-cell").style.gridRow,
        state: chip.textContent.toLowerCase(),
      }),
    ),
  ).toEqual([]);
  expect(
    Array.from(
      container.querySelectorAll(".baccarat-prediction-cell"),
      (cell) => cell.querySelector(".baccarat-prediction-chip").textContent,
    ),
  ).toEqual([...Array(10).fill("YES"), ...Array(10).fill("NO")]);
  expect(
    Array.from(
      container.querySelectorAll(".baccarat-prediction-cell"),
      (cell) => [cell.style.gridColumn, cell.style.gridRow],
    ),
  ).toEqual([
    ...Array.from({ length: 10 }, (_, index) => [
      String(index + 6),
      "1",
    ]),
    ...Array.from({ length: 10 }, (_, index) => [
      String(index + 5),
      "2",
    ]),
  ]);
  expect(
    container.querySelectorAll(
      ".baccarat-parity-cell[style*='grid-column: 1'] .baccarat-parity-chip, .baccarat-parity-cell[style*='grid-column: 2'] .baccarat-parity-chip",
    ),
  ).toHaveLength(0);
});

test("shows NO when either preceding value contains 4, 8, or 9", async () => {
  mockRoundHistory({
    success: true,
    coordinateHistory: {
      found: true,
      count: 16,
      results: [
        { x: 0, y: 0, result: "Banker", value: "17", markers: [] },
        { x: 1, y: 0, result: "Player", value: "2", markers: [] },
        { x: 2, y: 0, result: "Banker", value: "4", markers: [] },
        { x: 3, y: 0, result: "Player", value: "5", markers: [] },
        { x: 0, y: 1, result: "Banker", value: "6", markers: [] },
        { x: 1, y: 1, result: "Player", value: "9", markers: [] },
        { x: 2, y: 1, result: "Banker", value: "3", markers: [] },
        { x: 2, y: 2, result: "Player", value: "7", markers: [] },
        { x: 0, y: 3, result: "Banker", value: "1", markers: [] },
        { x: 1, y: 3, result: "Player", value: "4", markers: [] },
        { x: 2, y: 3, result: "Banker", value: "2", markers: [] },
        { x: 0, y: 4, result: "Banker", value: "7", markers: [] },
        { x: 1, y: 4, result: "Player", value: "3", markers: [] },
        { x: 2, y: 4, result: "Banker", value: "5", markers: [] },
        { x: 3, y: 4, result: "Player", value: "5", markers: [] },
        { x: 4, y: 4, result: "Banker", value: "5", markers: [] },
      ],
    },
  });

  const { container } = render(<App />);

  expect(
    await screen.findByText("Baccarat Odd/Even road board"),
  ).toBeInTheDocument();
  expect(screen.getByText("Wins · 3")).toBeInTheDocument();
  expect(screen.getByText("Losses · 1")).toBeInTheDocument();
  expect(
    Array.from(
      container.querySelectorAll(".baccarat-prediction-cell"),
      (cell) => cell.querySelector(".baccarat-prediction-chip").textContent,
    ),
  ).toEqual([
    ...Array(10).fill("NO"),
    ...Array(10).fill("NO"),
    ...Array(10).fill("N/A"),
    ...Array(10).fill("NO"),
    ...Array(10).fill("YES"),
  ]);
  expect(
    Array.from(
      container.querySelectorAll(".baccarat-pair-check-chip"),
      (chip) => ({
        cell: chip.closest(".baccarat-parity-cell").style.gridColumn,
        row: chip.closest(".baccarat-parity-cell").style.gridRow,
        state: chip.textContent,
        color: chip.classList.contains("no") ? "gray" : "yes",
      }),
    ),
  ).toEqual([
    { cell: "3", row: "1", state: "YES", color: "yes" },
    { cell: "4", row: "1", state: "NO", color: "gray" },
    { cell: "3", row: "2", state: "NO", color: "gray" },
    { cell: "3", row: "4", state: "NO", color: "gray" },
    { cell: "3", row: "5", state: "YES", color: "yes" },
    { cell: "4", row: "5", state: "YES", color: "yes" },
    { cell: "5", row: "5", state: "YES", color: "yes" },
  ]);
  expect(
    Array.from(
      container.querySelectorAll(".baccarat-outcome-chip"),
      (chip) => ({
        cell: chip.closest(".baccarat-parity-cell").style.gridColumn,
        row: chip.closest(".baccarat-parity-cell").style.gridRow,
        state: chip.textContent.toLowerCase(),
      }),
    ),
  ).toEqual([
    { cell: "3", row: "1", state: "win" },
    { cell: "3", row: "5", state: "win" },
    { cell: "4", row: "5", state: "loss" },
    { cell: "5", row: "5", state: "win" },
  ]);
  expect(
    container.querySelectorAll(
      ".baccarat-parity-cell[style*='grid-column: 3'][style*='grid-row: 3'] .baccarat-pair-check-chip",
    ),
  ).toHaveLength(0);
});

test("replaces a gray prediction cell with the arriving API result", async () => {
  const firstResponse = {
    success: true,
    coordinateHistory: {
      found: true,
      count: 3,
      results: [
        { x: 0, y: 0, result: "Banker", value: "1", markers: [] },
        { x: 1, y: 0, result: "Player", value: "2", markers: [] },
        { x: 2, y: 0, result: "Banker", value: "3", markers: [] },
      ],
    },
  };
  const secondResponse = {
    success: true,
    coordinateHistory: {
      found: true,
      count: 4,
      results: [
        ...firstResponse.coordinateHistory.results,
        { x: 3, y: 0, result: "Player", value: "5", markers: [] },
      ],
    },
  };
  mockFetch
    .mockResolvedValueOnce({
      ok: true,
      json: async () => firstResponse,
    })
    .mockResolvedValueOnce({
      ok: true,
      json: async () => secondResponse,
    });

  const { container } = render(<App />);

  expect(await screen.findByText("Baccarat Odd/Even road board")).toBeInTheDocument();
  expect(
    container.querySelector(
      ".baccarat-prediction-cell[style*='grid-column: 4']",
    ),
  ).toHaveTextContent("YES");

  fireEvent.click(screen.getByRole("button", { name: /refresh/i }));

  await waitFor(() => {
    expect(
      container.querySelector(
        ".baccarat-parity-grid .baccarat-cell[style*='grid-column: 4'] .baccarat-value",
      ),
    ).toHaveTextContent("5");
  });
  expect(
    container.querySelector(
      ".baccarat-prediction-cell[style*='grid-column: 5']",
    ),
  ).toHaveTextContent("YES");
  expect(
    container.querySelector(
      ".baccarat-prediction-cell[style*='grid-column: 4']",
    ),
  ).toBeNull();
});

test("flips win/loss for a green previous result and updates totals", async () => {
  mockRoundHistory({
    success: true,
    coordinateHistory: {
      found: true,
      count: 4,
      results: [
        { x: 0, y: 0, result: "Banker", value: "1", markers: [] },
        { x: 1, y: 0, result: "Tie", value: "2", markers: [] },
        { x: 2, y: 0, result: "Banker", value: "3", markers: [] },
        { x: 3, y: 0, result: "Player", value: "3", markers: [] },
      ],
    },
  });

  const { container } = render(<App />);

  expect(
    await screen.findByText("Baccarat Odd/Even road board"),
  ).toBeInTheDocument();
  expect(screen.getByText("Wins · 1")).toBeInTheDocument();
  expect(screen.getByText("Losses · 1")).toBeInTheDocument();
  expect(
    Array.from(
      container.querySelectorAll(".baccarat-outcome-chip"),
      (chip) => ({
        column: chip.closest(".baccarat-parity-cell").style.gridColumn,
        state: chip.textContent,
      }),
    ),
  ).toEqual([
    { column: "3", state: "LOSS" },
    { column: "4", state: "WIN" },
  ]);
});

test("highlights matching values without rendering the previous-results section", async () => {
  mockRoundHistory({
    success: true,
    dateId: "2026-10-16",
    coordinateHistory: {
        found: true,
        count: 3,
        results: [
          {
            x: 0,
            y: 0,
            result: "Banker",
            value: "7",
            color: "#EC2024",
            markers: [],
          },
          {
            x: 1,
            y: 0,
            result: "Player",
            value: "4",
            color: "#2475D0",
            markers: [],
          },
          {
            x: 2,
            y: 0,
            result: "Banker",
            value: "4",
            color: "#EC2024",
            markers: [],
          },
        ],
    },
  });

  const { container } = render(<App />);

  expect(await screen.findByText("Baccarat road board")).toBeInTheDocument();
  expect(
    screen.queryByText("Matching values and their previous results"),
  ).toBeNull();
  expect(container.querySelectorAll(".baccarat-cell.paired")).toHaveLength(2);
});

test("does not pair equal values separated by a different result", async () => {
  mockRoundHistory({
    success: true,
    dateId: "2026-10-16",
    coordinateHistory: {
        found: true,
        count: 3,
        results: [
          { x: 0, y: 0, result: "Banker", value: "4", markers: [] },
          { x: 1, y: 0, result: "Player", value: "7", markers: [] },
          { x: 2, y: 0, result: "Banker", value: "4", markers: [] },
        ],
    },
  });

  const { container } = render(<App />);

  expect(await screen.findByText("Baccarat road board")).toBeInTheDocument();
  expect(screen.queryByText("Matching values and their previous results")).toBeNull();
  expect(container.querySelectorAll(".baccarat-cell.paired")).toHaveLength(0);
});

test("shows the prior three values, matching pair, and Banker or Player target", async () => {
  const values = [
    ["Player", "8"],
    ["Banker", "6"],
    ["Player", "5"],
    ["Player", "7"],
    ["Banker", "7"],
    ["Banker", "9"],
    ["Player", "4"],
    ["Player", "3"],
    ["Banker", "3"],
    ["Player", "2"],
  ];

  mockRoundHistory({
    success: true,
    dateId: "2026-10-16",
    coordinateHistory: {
        found: true,
        count: values.length,
        results: values.map(([result, value], x) => ({
          x,
          y: 0,
          result,
          value,
          color: x === 5 ? "#b51e2b" : x === 9 ? "#1768bd" : null,
          markers: [],
        })),
    },
  });

  const { container } = render(<App />);

  expect(
    await screen.findByText("Consecutive number signals"),
  ).toBeInTheDocument();
  const bankerSignal = container.querySelector(".sequence-signal.banker");
  const playerSignal = container.querySelector(".sequence-signal.player");

  expect(bankerSignal).toHaveTextContent("Banker target");
  expect(
    Array.from(bankerSignal.querySelectorAll(".sequence-signal-value")).map(
      (tile) => tile.textContent,
    ),
  ).toEqual(["8", "6", "5", "7", "7", "9"]);
  expect(playerSignal).toHaveTextContent("Player target");
  expect(
    Array.from(playerSignal.querySelectorAll(".sequence-signal-value")).map(
      (tile) => tile.textContent,
    ),
  ).toEqual(["7", "9", "4", "3", "3", "2"]);
  expect(bankerSignal.style.getPropertyValue("--signal-color")).toBe("#b51e2b");
  expect(playerSignal.style.getPropertyValue("--signal-color")).toBe("#1768bd");
  expect(
    Array.from(bankerSignal.querySelectorAll(".sequence-signal-value")).map(
      (tile) => tile.style.getPropertyValue("--result-color"),
    ),
  ).toEqual([
    "#2475d0",
    "#ec2024",
    "#2475d0",
    "#2475d0",
    "#ec2024",
    "#b51e2b",
  ]);
  expect(
    Array.from(playerSignal.querySelectorAll(".sequence-signal-value")).map(
      (tile) => tile.style.getPropertyValue("--result-color"),
    ),
  ).toEqual([
    "#ec2024",
    "#b51e2b",
    "#2475d0",
    "#2475d0",
    "#ec2024",
    "#1768bd",
  ]);

  const latestSignal = container.querySelector(".sequence-signal.pending");
  expect(latestSignal).toHaveTextContent("Latest results · next");
  expect(
    Array.from(latestSignal.querySelectorAll(".sequence-signal-value")).map(
      (tile) => tile.textContent,
    ),
  ).toEqual(["4", "3", "3", "2", "-"]);
  expect(
    Array.from(latestSignal.querySelectorAll(".sequence-signal-value")).map(
      (tile) => tile.style.getPropertyValue("--result-color"),
    ),
  ).toEqual(["#2475d0", "#2475d0", "#ec2024", "#1768bd", ""]);
});

test("shows placeholders when a matching pair has fewer than three prior results", async () => {
  const values = [
    ["Player", "8"],
    ["Banker", "5"],
    ["Player", "5"],
    ["Banker", "9"],
  ];

  mockRoundHistory({
    success: true,
    dateId: "2026-10-16",
    coordinateHistory: {
        found: true,
        count: values.length,
        results: values.map(([result, value], x) => ({
          x,
          y: 0,
          result,
          value,
          markers: [],
        })),
    },
  });

  const { container } = render(<App />);
  const bankerSignal = await screen.findByText("Banker target");

  expect(
    Array.from(
      bankerSignal.parentElement.querySelectorAll(".sequence-signal-value"),
    ).map((tile) => tile.textContent),
  ).toEqual(["-", "-", "8", "5", "5", "9"]);
  expect(
    Array.from(
      bankerSignal.parentElement.querySelectorAll(".sequence-signal-value"),
    ).map((tile) => tile.style.getPropertyValue("--result-color")),
  ).toEqual(["", "", "#2475d0", "#ec2024", "#2475d0", "#ec2024"]);
});

test("shows round-history API errors instead of reading Firebase data", async () => {
  mockFetch.mockResolvedValue({
    ok: false,
    status: 503,
    json: async () => ({
      success: false,
      error: "Game iframe is not ready. Open the game and try again.",
    }),
  });
  jest.spyOn(console, "error").mockImplementation(() => {});

  render(<App />);

  expect(
    await screen.findByText(
      "Game iframe is not ready. Open the game and try again.",
    ),
  ).toBeInTheDocument();
});
