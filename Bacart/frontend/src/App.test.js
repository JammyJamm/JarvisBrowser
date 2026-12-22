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
    container.querySelectorAll(".baccarat-grid .baccarat-cell"),
  ).toHaveLength(2);
  expect(
    container.querySelector(".baccarat-grid").style.gridTemplateColumns,
  ).toBe("repeat(2, 64px)");
  expect(
    container.querySelector(
      ".baccarat-grid .baccarat-value",
    ),
  ).toHaveTextContent("4");
  expect(container.querySelectorAll(".baccarat-marker")).toHaveLength(1);
});

test("compares adjacent coordinates by their colors and refreshes the comparison", async () => {
  const firstResults = [
    { x: 0, y: 0, result: "Player", value: "9", color: "#EC2024" },
    { x: 1, y: 0, result: "Banker", value: "4", color: "#EC2024" },
    { x: 0, y: 1, result: "Tie", value: "5", color: "#159252" },
    { x: 1, y: 1, result: "Player", value: "5", color: "#EC2024" },
    { x: 2, y: 0, result: "Tie", value: "4", color: "#2E83FF" },
    { x: 3, y: 5, result: "Banker", value: "9", color: "#EC2024" },
  ];
  const refreshedResults = firstResults.map((result) =>
    result.y === 0 && result.x === 1
      ? { ...result, color: "#2E83FF" }
      : result.y === 0 && result.x === 2
        ? { ...result, color: "#EC2024" }
        : result,
  );
  mockFetch
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        coordinateHistory: { found: true, count: firstResults.length, results: firstResults },
      }),
    })
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        coordinateHistory: {
          found: true,
          count: refreshedResults.length,
          results: refreshedResults,
        },
      }),
    });

  const { container } = render(<App />);

  expect(
    await screen.findByText("Round-history comparison"),
  ).toBeInTheDocument();
  expect(screen.getByText("X = 0")).toBeInTheDocument();
  expect(screen.getByText("X = 3")).toBeInTheDocument();
  const comparisonTable = container.querySelector(".round-comparison-table");
  const matrixRows = comparisonTable.querySelectorAll("tbody tr");
  expect(matrixRows).toHaveLength(6);
  expect(
    Array.from(matrixRows, (row) => row.querySelector("th").textContent),
  ).toEqual(["0", "1", "2", "3", "4", "5"]);
  expect(container.querySelectorAll(".round-comparison-chip.same")).toHaveLength(
    2,
  );
  expect(
    container.querySelectorAll(".round-comparison-chip.not-same"),
  ).toHaveLength(1);
  expect(
    comparisonTable.querySelector(".round-comparison-chip.not-same"),
  ).toHaveTextContent("NOT");
  expect(
    container.querySelectorAll(".round-comparison-chip.not-comparable"),
  ).toHaveLength(1);
  expect(comparisonTable).not.toHaveTextContent("#EC2024");
  expect(comparisonTable).not.toHaveTextContent("#159252");
  const sameCell = comparisonTable.querySelector(
    'td[data-x="1"][data-y="0"]',
  );
  expect(
    sameCell.querySelector(
      ".round-comparison-number-wrap .round-comparison-chip.same",
    ),
  ).toBeInTheDocument();
  const sameCellNumbers = sameCell.querySelectorAll(
    ".round-comparison-number-chip",
  );
  expect(sameCellNumbers).toHaveLength(1);
  expect(sameCellNumbers[0]).toHaveTextContent("4");
  expect(sameCellNumbers[0].style.getPropertyValue("--result-color")).toBe(
    "#EC2024",
  );
  expect(comparisonTable).not.toHaveTextContent("vs");
  const greenRedCell = comparisonTable.querySelector(
    'td[data-x="1"][data-y="1"]',
  );
  expect(
    greenRedCell.querySelector(".round-comparison-chip.same"),
  ).toBeInTheDocument();
  const blueCell = comparisonTable.querySelector('td[data-x="2"][data-y="0"]');
  expect(
    blueCell
      .querySelector(".round-comparison-number-chip")
      .style.getPropertyValue("--result-color"),
  ).toBe("#2E83FF");
  expect(
    comparisonTable
      .querySelector('td[data-x="0"][data-y="1"]')
      .querySelector(".round-comparison-number-chip")
      .style.getPropertyValue("--result-color"),
  ).toBe("#159252");
  expect(
    comparisonTable
      .querySelector('td[data-x="3"][data-y="5"]')
      .querySelector(".round-comparison-chip.not-comparable"),
  ).toHaveTextContent("N/A");

  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

  await waitFor(() => {
    expect(container.querySelectorAll(".round-comparison-chip.same")).toHaveLength(
      1,
    );
    expect(
      container.querySelectorAll(".round-comparison-chip.not-same"),
    ).toHaveLength(2);
  });
});

test("shows WIN, LOSS, or NO in row five from column comparison counts", async () => {
  const colorsByColumn = [
    Array(6).fill("#EC2024"),
    ["#EC2024", "#EC2024", "#2E83FF", "#2E83FF", "#EC2024", "#EC2024"],
    ["#2E83FF", "#2E83FF", "#EC2024", "#2E83FF", "#EC2024", "#EC2024"],
    ["#2E83FF", "#2E83FF", "#2E83FF", "#2E83FF", "#2E83FF", "#159252"],
  ];
  const results = colorsByColumn.flatMap((column, x) =>
    column.map((color, y) => ({
      x,
      y,
      result:
        color === "#159252"
          ? "Tie"
          : color === "#EC2024"
            ? "Banker"
            : "Player",
      value: String(y + 1),
      color,
    })),
  );
  mockRoundHistory({
    success: true,
    coordinateHistory: { found: true, count: results.length, results },
  });

  const { container } = render(<App />);
  await screen.findByText("Round-history comparison");

  const comparisonTable = container.querySelector(".round-comparison-table");
  const rowFiveCell = (x) =>
    comparisonTable.querySelector(`td[data-x="${x}"][data-y="5"]`);
  expect(
    rowFiveCell(0).querySelector(".round-comparison-outcome-chip"),
  ).toHaveTextContent("NO");
  expect(
    rowFiveCell(1).querySelector(".round-comparison-outcome-chip.win"),
  ).toHaveTextContent("WIN");
  expect(
    rowFiveCell(1).querySelector(".round-comparison-chip.same"),
  ).toHaveTextContent("SAME");
  expect(
    rowFiveCell(2).querySelector(".round-comparison-outcome-chip.loss"),
  ).toHaveTextContent("LOSS");
  expect(
    rowFiveCell(2).querySelector(".round-comparison-chip.same"),
  ).toHaveTextContent("SAME");
  expect(
    rowFiveCell(3).querySelector(".round-comparison-outcome-chip.no"),
  ).toHaveTextContent("NO");
  expect(
    rowFiveCell(3).querySelector(".round-comparison-chip.same"),
  ).toHaveTextContent("SAME");
});

test("toggles GREEN comparison mapping from RED to BLUE", async () => {
  mockRoundHistory({
    success: true,
    coordinateHistory: {
      found: true,
      count: 2,
      results: [
        { x: 0, y: 0, result: "Tie", value: "7", color: "#159252" },
        { x: 1, y: 0, result: "Banker", value: "8", color: "#EC2024" },
      ],
    },
  });

  const { container } = render(<App />);
  await screen.findByText("Round-history comparison");

  const redModeToggle = screen.getByLabelText("Green/Tie as RED");
  expect(redModeToggle).toBeChecked();
  const comparisonCell = container.querySelector(
    'td[data-x="1"][data-y="0"]',
  );
  expect(
    comparisonCell.querySelector(".round-comparison-chip.same"),
  ).toHaveTextContent("SAME");

  fireEvent.click(redModeToggle);

  expect(screen.getByLabelText("Green/Tie as BLUE")).not.toBeChecked();
  expect(
    comparisonCell.querySelector(".round-comparison-chip.not-same"),
  ).toHaveTextContent("NOT");
});

test("highlights the bead immediately before the previous occurrence of Recent -1", async () => {
  mockRoundHistory({
    success: true,
    coordinateHistory: {
      found: true,
      count: 6,
      results: [
        { x: 0, y: 0, result: "Banker", value: "4", color: "#EC2024", markers: [] },
        {
          x: 1,
          y: 0,
          result: "Player",
          value: "6",
          color: "#2475D0",
          markers: [{ fill: "#EC2024", cx: "4", cy: "4", r: "2" }],
        },
        { x: 2, y: 0, result: "Player", value: "6", color: "#2475D0", markers: [] },
        { x: 3, y: 0, result: "Banker", value: "7", color: "#EC2024", markers: [] },
        { x: 4, y: 0, result: "Tie", value: "6", color: "#27A36A", markers: [] },
        { x: 5, y: 0, result: "Banker", value: "5", color: "#EC2024", markers: [] },
      ],
    },
  });
  const { container } = render(<App />);

  expect(
    await screen.findByText("Recent -1: 6 → Previous: 6"),
  ).toBeInTheDocument();
  const beads = container.querySelectorAll(".baccarat-grid .baccarat-cell");
  expect(beads).toHaveLength(6);
  expect(beads[1]).toHaveClass("previous-result-highlight");
  expect(beads[1].querySelector(".baccarat-value")).toHaveTextContent("6");
  expect(beads[1].style.getPropertyValue("--result-color")).toBe("#2475D0");
  expect(beads[1].querySelectorAll(".baccarat-marker")).toHaveLength(1);
  expect(beads[1].style.gridColumn).toBe("2");
  expect(beads[1].style.gridRow).toBe("1");
  expect(beads[5]).not.toHaveClass("previous-result-highlight");
});

test("renders saved five-number Tie windows with number, color, and pair", async () => {
  mockRoundHistory({
    success: true,
    tieWindows: [
      {
        id: "tie-2-0",
        tieCoordinate: { x: 2, y: 0 },
        results: [
          { number: 2, color: "#ec2024", pair: false },
          { number: 5, color: "#2475d0", pair: true },
          { number: 7, color: "#27a36a", pair: false },
          { number: 3, color: "#ec2024", pair: false },
          { number: 8, color: "#2475d0", pair: true },
        ],
      },
    ],
  });

  const { container } = render(<App />);

  expect(await screen.findByText("Five-number Tie table")).toBeInTheDocument();
  expect(screen.getByText("1 Tie windows")).toBeInTheDocument();
  expect(
    Array.from(
      container.querySelectorAll(".tie-window-table thead th"),
      (cell) => cell.textContent,
    ),
  ).toEqual([
    "Tie position",
    "n-3",
    "n-2",
    "n-1 · Tie",
    "n",
    "n+1",
    "Next number",
  ]);
  const rows = container.querySelectorAll(".tie-window-table tbody tr");
  expect(rows).toHaveLength(1);
  expect(rows[0].querySelectorAll("td")).toHaveLength(6);
  const cells = Array.from(rows[0].querySelectorAll("td"));
  expect(cells).toHaveLength(6);
  expect(
    Array.from(
      cells.slice(0, 5),
      (cell) => cell.querySelector(".five-number-road-value").textContent,
    ),
  ).toEqual(["2", "5", "7", "3", "8"]);
  expect(cells[0].querySelector(".five-number-road-cell")).toHaveClass(
    "baccarat-cell",
  );
  expect(
    cells[0].querySelector(".five-number-road-cell").style.getPropertyValue(
      "--result-color",
    ),
  ).toBe("#ec2024");
  expect(cells[1].querySelector(".five-number-road-cell")).toHaveClass("paired");
  expect(cells[1].querySelector(".baccarat-pair-badge")).toHaveTextContent(
    "PAIR",
  );
  expect(cells[2]).toHaveClass("tie-number-cell");
  expect(cells[0]).not.toHaveTextContent("#ec2024");
  expect(cells[0]).not.toHaveTextContent("Pair: No");
  expect(cells[2]).not.toHaveTextContent("Pair: No");
});

test("shows Recent -6 through Latest when there is no complete Tie window", async () => {
  mockRoundHistory({
    success: true,
    coordinateHistory: {
      found: true,
      count: 3,
      results: [
        { x: 0, y: 0, value: "4", result: "Banker", markers: [] },
        { x: 1, y: 0, value: "7", result: "Player", markers: [] },
        { x: 2, y: 0, value: "2", result: "Banker", markers: [] },
      ],
    },
  });

  const { container } = render(<App />);

  expect(
    await screen.findByText(
      "No complete Tie window was found in the live results. Showing the latest seven results instead.",
    ),
  ).toBeInTheDocument();
  expect(
    Array.from(
      container.querySelectorAll(
        ".latest-round-table tbody tr:first-child td .five-number-road-value",
      ),
      (tile) => tile.textContent,
    ),
  ).toEqual(["-", "-", "-", "-", "4", "7", "2"]);
  expect(
    container.querySelector(".latest-round-table tbody th"),
  ).toHaveTextContent("Last number from Sequence");
});

test("uses Recent -1 for the previous-occurrence lookup and displays it under Recent -1", async () => {
  const values = ["4", "6", "9", "6", "9", "8", "9", "4"];
  mockRoundHistory({
    success: true,
    svgRounds: [values],
    coordinateHistory: {
      found: true,
      count: values.length,
      results: values.map((value, x) => ({
        x,
        y: 0,
        value,
        result: x % 2 === 0 ? "Banker" : "Player",
        markers:
          x === 3
            ? [{ fill: "#EC2024", cx: "4", cy: "4", r: "2" }]
            : [],
      })),
    },
  });

  const { container } = render(<App />);

  expect(
    await screen.findByText("Recent -1: 9 → Previous: 6"),
  ).toBeInTheDocument();
  const headings = Array.from(
    container.querySelectorAll(".latest-round-table thead th"),
    (heading) => heading.textContent,
  );
  expect(headings).toEqual([
    "Sequence",
    "Recent -6",
    "Recent -5",
    "Recent -4",
    "Recent -3",
    "Recent -2",
    "Recent -1",
    "Latest",
    "Next number",
  ]);
  const latestRow = container.querySelectorAll(
    ".latest-round-table tbody tr",
  )[0];
  expect(latestRow.querySelector("th")).toHaveTextContent(
    "Last number from Sequence",
  );
  const cells = latestRow.querySelectorAll("td");
  expect(cells).toHaveLength(8);
  expect(cells[5].querySelector(".five-number-road-value")).toHaveTextContent("9");
  expect(cells[7].querySelector(".five-number-road-value")).toHaveTextContent("6");
  expect(cells[7].querySelector(".five-number-road-cell").title).toContain(
    "previous occurrence of Recent -1 (9)",
  );
  expect(cells[7].querySelector(".five-number-road-cell").style.getPropertyValue("--result-color")).toBe("#2475d0");
  expect(
    Array.from(
      Array.from(cells).slice(0, 7),
      (cell) => cell.querySelector(".five-number-road-value").textContent,
    ),
  ).toEqual(["6", "9", "6", "9", "8", "9", "4"]);
  const nextRow = container.querySelectorAll(
    ".latest-round-table tbody tr",
  )[1];
  expect(nextRow.querySelector("th")).toHaveTextContent("Next number");
  expect(
    Array.from(
      Array.from(nextRow.querySelectorAll("td")).slice(0, 7),
      (cell) => cell.querySelector(".five-number-road-value")?.textContent ?? "-",
    ),
  ).toEqual(["-", "-", "4", "6", "-", "6", "-"]);
  expect(nextRow.querySelectorAll("td")[5]).toHaveTextContent("6");
  expect(nextRow.querySelectorAll("td")[5].querySelector(".five-number-road-cell"))
    .not.toHaveClass("five-number-next-mismatch");
  expect(
    nextRow.querySelectorAll("td")[5].querySelector(".baccarat-pair-badge"),
  ).toHaveTextContent("PAIR");
});

test("uses the nearest previous occurrence and preserves the target bead color", async () => {
  const values = ["7", "6", "9", "6", "9", "9", "4"];
  mockRoundHistory({
    success: true,
    svgRounds: [values],
    coordinateHistory: {
      found: true,
      count: values.length,
      results: values.map((value, x) => ({
        x,
        y: 0,
        value,
        result: x % 2 === 0 ? "Banker" : "Player",
        markers: [],
      })),
    },
  });

  const { container } = render(<App />);
  expect(
    await screen.findByText("Recent -1: 9 → Previous: 6"),
  ).toBeInTheDocument();
  const latestRow = container.querySelectorAll(
    ".latest-round-table tbody tr",
  )[0];
  expect(latestRow.querySelectorAll("td")[5]).toHaveTextContent("9");
  expect(
    latestRow
      .querySelectorAll("td")[7]
      .querySelector(".five-number-road-cell")
      .style.getPropertyValue("--result-color"),
  ).toBe("#2475d0");
  expect(
    container.querySelectorAll(".baccarat-grid .previous-result-highlight"),
  ).toHaveLength(3);
  expect(
    Array.from(
      container.querySelectorAll(".baccarat-grid .previous-result-highlight"),
      (bead) => bead.querySelector(".baccarat-value").textContent,
    ),
  ).toEqual(["7", "6", "6"]);
});

test("does not render the removed Odd/Even road boards", async () => {
  mockRoundHistory({
    success: true,
    coordinateHistory: {
      found: true,
      count: 1,
      results: [{ x: 0, y: 0, result: "Banker", value: "7", markers: [] }],
    },
  });

  render(<App />);

  expect(await screen.findByText("Baccarat road board")).toBeInTheDocument();
  expect(screen.queryByText("Baccarat Odd/Even road board")).toBeNull();
  expect(
    screen.queryByText("Baccarat Odd/Even road board (No Win/Loss)"),
  ).toBeNull();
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

test("shows the latest-results-next placeholders when the live API has no results", async () => {
  mockRoundHistory({
    success: true,
    dateId: "2026-12-05",
    coordinateHistory: {
      found: false,
      count: 0,
      results: [],
    },
  });

  const { container } = render(<App />);

  expect(
    await screen.findByText("Latest results · next"),
  ).toBeInTheDocument();
  expect(screen.getByText(/0 results · Last update:/)).toBeInTheDocument();
  expect(
    container.querySelectorAll(".sequence-signal.pending .sequence-signal-value"),
  ).toHaveLength(5);
  expect(
    Array.from(
      container.querySelectorAll(
        ".sequence-signal.pending .sequence-signal-value",
      ),
      (tile) => tile.textContent,
    ),
  ).toEqual(["-", "-", "-", "-", "-"]);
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
