import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

// Vitest runs without globals here, so Testing Library can't register its own afterEach and a
// rendered tree stays mounted until the file's window is torn down. Async work that lands after
// that (a view-cache refresh calling a listener) then throws "window is not defined" and fails
// the run, though every test passed. The setup file unmounts after each test; this holds it.
describe("test setup", () => {
  it("renders a tree", () => {
    render(<p>left over</p>);
    expect(screen.getByText("left over")).toBeInTheDocument();
  });

  it("unmounts the last test's tree before the next test starts", () => {
    expect(screen.queryByText("left over")).toBeNull();
  });
});
