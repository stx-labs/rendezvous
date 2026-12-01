import type { EventEmitter } from "node:events";

import type { ContractInterfaceFunction } from "@stacks/clarinet-sdk-wasm";
import type { ClarityValue } from "@stacks/transactions";
import fc, { type RunDetailsCommon } from "fast-check";

import { green } from "./colors";
import {
  escapeNonPrintable,
  getContractNameFromContractId,
  printCV,
} from "./shared";

type FastCheckRunDetails = RunDetailsCommon<unknown>;

/**
 * Carries the Clarity error behind a failure. Implemented by the errors that
 * falsified invariants and failed property tests throw, so the reporter and
 * those errors cannot drift apart.
 */
export interface ClarityErrorCarrier {
  readonly clarityError: string;
}

/**
 * An error thrown during a test. Only some carry a Clarity error.
 */
type ReportedError = Error & Partial<ClarityErrorCarrier>;

/**
 * The details of a test run that the reporter reads. The fields typed from
 * `FastCheckRunDetails` follow fast-check's own type, so a rename upstream
 * fails the build instead of silently reading undefined.
 */
export interface RunDetails {
  /** Indicates if the test run failed. */
  failed: FastCheckRunDetails["failed"];
  /** The number of test cases that were run. */
  numRuns: FastCheckRunDetails["numRuns"];
  /** The replay seed for reproducing the failure. */
  seed: FastCheckRunDetails["seed"];
  /** The fast-check path to the counterexample. */
  counterexamplePath?: FastCheckRunDetails["counterexamplePath"];
  /** The input that caused the failure. */
  counterexample: CounterExample[];
  /** The error thrown during the test, as set by fast-check. */
  errorInstance?: ReportedError;
  /** Read when `errorInstance` is not set. fast-check itself never sets it. */
  error?: ReportedError;
}

type CounterExample = TestCounterExample | InvariantCounterExample;

interface TestCounterExample {
  rendezvousContractId: string;
  selectedTestFunction: ContractInterfaceFunction;
  functionArgs: any;
  testCaller: [string, string];
}

interface InvariantCounterExample {
  rendezvousContractId: string;
  selectedFunctions: ContractInterfaceFunction[];
  selectedFunctionsArgsList: any[];
  sutCallers: [string, string][];
  selectedInvariant: ContractInterfaceFunction;
  invariantArgs: any;
  invariantCaller: [string, string];
}

interface SutFunctionStatistics {
  thrown: number;
  successful: Map<string, number>;
  failed: Map<string, number>;
}

interface InvariantFunctionStatistics {
  successful: Map<string, number>;
  failed: Map<string, number>;
}

interface TestFunctionStatistics {
  successful: Map<string, number>;
  discarded: Map<string, number>;
  failed: Map<string, number>;
}

export interface Statistics {
  sut?: SutFunctionStatistics;
  invariant?: InvariantFunctionStatistics;
  test?: TestFunctionStatistics;
}

/**
 * Options for configuring tree statistics reporting.
 */
interface StatisticsTreeOptions {
  isLastSection?: boolean;
  baseIndent?: string;
}

/**
 * Heatstrokes Reporter
 *
 * Provides a detailed report when a test run test ends. In case of failure,
 * includes the contract, functions, arguments, outputs, and the specific
 * invariant or property test that failed.
 * @param runDetails The details of the test run provided by fast-check.
 * @param radio The event emitter to log messages.
 * @param type The type of test that failed: invariant or property.
 * @param statistics The execution statistics to report.
 * @returns void
 */
export const reporter = (
  runDetails: RunDetails,
  radio: EventEmitter,
  type: "invariant" | "test",
  statistics: Statistics,
) => {
  const { counterexample, counterexamplePath, failed, numRuns, seed } =
    runDetails;

  if (failed) {
    const error = runDetails.errorInstance || runDetails.error;

    // Extract the actual Clarity error once for both error types.
    // Runtime errors quote the raw arguments, so escape them before logging.
    const clarityError = escapeNonPrintable(
      error?.clarityError ||
        error?.message ||
        error?.toString() ||
        "Unknown error",
    );

    // Report general run data.
    radio.emit(
      "logFailure",
      `\nError: Property failed after ${numRuns} tests.`,
    );
    radio.emit("logFailure", `Seed : ${seed}`);
    if (counterexamplePath) {
      radio.emit("logFailure", `Counterexample path : ${counterexamplePath}`);
    }
    switch (type) {
      case "invariant": {
        const ce = counterexample[0] as InvariantCounterExample;
        // Report specific run data for the invariant testing type.
        radio.emit("logFailure", `\nCounterexample:`);
        radio.emit(
          "logFailure",
          `- Contract : ${getContractNameFromContractId(
            ce.rendezvousContractId,
          )}`,
        );
        radio.emit(
          "logFailure",
          `- Functions: ${ce.selectedFunctions
            .map(
              (selectedFunction: ContractInterfaceFunction) =>
                selectedFunction.name,
            )
            .join(", ")} (${ce.selectedFunctions
            .map(
              (selectedFunction: ContractInterfaceFunction) =>
                selectedFunction.access,
            )
            .join(", ")})`,
        );
        radio.emit(
          "logFailure",
          `- Arguments: ${ce.selectedFunctionsArgsList
            .map((selectedFunctionArgs: ClarityValue[]) =>
              selectedFunctionArgs.map(printCV).join(" "),
            )
            .join(", ")}`,
        );
        radio.emit(
          "logFailure",
          `- Callers  : ${ce.sutCallers
            .map((sutCaller: [string, string]) => sutCaller[0])
            .join(", ")}`,
        );
        radio.emit(
          "logFailure",
          `- Outputs  : ${ce.selectedFunctions
            .map((selectedFunction: ContractInterfaceFunction) =>
              JSON.stringify(selectedFunction.outputs),
            )
            .join(", ")}`,
        );
        radio.emit(
          "logFailure",
          `- Invariant: ${ce.selectedInvariant.name} (${ce.selectedInvariant.access})`,
        );
        radio.emit(
          "logFailure",
          `- Arguments: ${(ce.invariantArgs as ClarityValue[])
            .map(printCV)
            .join(" ")}`,
        );
        radio.emit("logFailure", `- Caller   : ${ce.invariantCaller[0]}`);

        radio.emit(
          "logFailure",
          `\nWhat happened? Rendezvous went on a rampage and found a weak spot:\n`,
        );

        const formattedError = `The invariant "${
          ce.selectedInvariant.name
        }" returned:\n\n${clarityError
          .toString()
          .split("\n")
          .map((line: string) => "    " + line)
          .join("\n")}\n`;

        radio.emit("logFailure", formattedError);

        break;
      }
      case "test": {
        const ce = counterexample[0] as TestCounterExample;

        // Report specific run data for the property testing type.
        radio.emit("logFailure", `\nCounterexample:`);
        radio.emit(
          "logFailure",
          `- Contract : ${getContractNameFromContractId(
            ce.rendezvousContractId,
          )}`,
        );
        radio.emit(
          "logFailure",
          `- Test Function : ${ce.selectedTestFunction.name} (${ce.selectedTestFunction.access})`,
        );
        radio.emit(
          "logFailure",
          `- Arguments     : ${(ce.functionArgs as ClarityValue[])
            .map(printCV)
            .join(" ")}`,
        );
        radio.emit("logFailure", `- Caller        : ${ce.testCaller[0]}`);
        radio.emit(
          "logFailure",
          `- Outputs       : ${JSON.stringify(ce.selectedTestFunction.outputs)}`,
        );

        radio.emit(
          "logFailure",
          `\nWhat happened? Rendezvous went on a rampage and found a weak spot:\n`,
        );

        const formattedError = `The test function "${
          ce.selectedTestFunction.name
        }" returned:\n\n${clarityError
          .toString()
          .split("\n")
          .map((line: string) => "    " + line)
          .join("\n")}\n`;

        radio.emit("logFailure", formattedError);
        break;
      }
    }

    // Set non-zero exit code to properly signal test failure to shells,
    // scripts, CI systems, and other tools that check process exit status.
    process.exitCode = 1;
  } else {
    // A test or invariant without a passing check was never exercised, so do
    // not report it as passed. Discarded cases are not checks, and random
    // selection can skip a function entirely in short runs.
    const checks =
      type === "invariant" ? statistics.invariant : statistics.test;
    const unchecked = [...(checks?.successful ?? [])]
      .filter(([, count]) => count === 0)
      .map(([name]) => name);

    // Only invariant runs call public functions.
    const sut = statistics.sut;
    const allCallsThrew =
      sut !== undefined &&
      sut.thrown > 0 &&
      sut.thrown ===
        computeTotalCount(sut.successful) + computeTotalCount(sut.failed);

    if (allCallsThrew) {
      radio.emit(
        "logInfo",
        `\nWarning: inconclusive after ${numRuns} runs: ` +
          "every public call threw.\n",
      );
    }

    if (unchecked.length > 0) {
      const reason =
        type === "invariant"
          ? "They were never selected."
          : "They were never selected or all of their cases were discarded.";
      radio.emit(
        "logInfo",
        `\nWarning: not checked after ${numRuns} runs: ` +
          `${unchecked.join(", ")}.\n${reason}\n`,
      );
    }

    if (allCallsThrew || unchecked.length > 0) {
      radio.emit("unchecked");
    } else {
      radio.emit(
        "logMessage",
        green(
          `\nOK, ${
            type === "invariant" ? "invariants" : "properties"
          } passed after ${numRuns} runs.\n`,
        ),
      );
    }
  }
  reportStatistics(statistics, type, radio);
  radio.emit("logMessage", "\n");
};

/**
 * Increments the count for a function in a statistics map.
 * @param counts The statistics map.
 * @param name The function name.
 */
export const incrementCount = (counts: Map<string, number>, name: string) => {
  counts.set(name, (counts.get(name) ?? 0) + 1);
};

/**
 * Keeps the statistics as they were at the first failure. Without bailing,
 * fast-check re-runs the predicate while shrinking, and those attempts would
 * otherwise be counted as test cases.
 * @param statistics The statistics updated by the predicate.
 * @returns `track` to wrap the predicate and `get` to read the statistics to
 * report.
 */
export const trackFailureStatistics = (statistics: Statistics) => {
  let atFailure: Statistics | undefined = undefined;
  return {
    track:
      <T, R>(predicate: (input: T) => Promise<R>) =>
      async (input: T) => {
        try {
          return await predicate(input);
        } catch (error) {
          // A failed precondition skips the case, it is not a failure.
          if (!fc.PreconditionFailure.isFailure(error)) {
            atFailure ??= structuredClone(statistics);
          }
          throw error;
        }
      },
    get: () => atFailure ?? statistics,
  };
};

const ARROW = "->";
const SUCCESS_SYMBOL = "+";
const FAIL_SYMBOL = "-";
const WARN_SYMBOL = "!";

/**
 * Reports execution statistics in a tree-like format.
 * @param statistics The statistics object containing test execution data.
 * @param type The type of test being reported.
 * @param radio The event emitter for logging messages.
 */
const reportStatistics = (
  statistics: Statistics,
  type: "invariant" | "test",
  radio: EventEmitter,
): void => {
  if (
    (type === "invariant" && (!statistics.invariant || !statistics.sut)) ||
    (type === "test" && !statistics.test)
  ) {
    radio.emit("logMessage", "No statistics available for this run");
    return;
  }

  radio.emit("logMessage", `\nEXECUTION STATISTICS\n`);

  switch (type) {
    case "invariant": {
      radio.emit("logMessage", "│ PUBLIC FUNCTION CALLS");
      radio.emit("logMessage", "│");
      radio.emit("logMessage", `├─ ${SUCCESS_SYMBOL} SUCCESSFUL`);
      logAsTree(Object.fromEntries(statistics.sut!.successful), radio);

      radio.emit("logMessage", "│");
      radio.emit("logMessage", `├─ ${FAIL_SYMBOL} IGNORED`);
      logAsTree(Object.fromEntries(statistics.sut!.failed), radio);

      radio.emit("logMessage", "│");
      radio.emit("logMessage", "│ INVARIANT CHECKS");
      radio.emit("logMessage", "│");
      radio.emit("logMessage", `├─ ${SUCCESS_SYMBOL} PASSED`);
      logAsTree(Object.fromEntries(statistics.invariant!.successful), radio);

      radio.emit("logMessage", "│");
      radio.emit("logMessage", `└─ ${FAIL_SYMBOL} FAILED`);
      logAsTree(Object.fromEntries(statistics.invariant!.failed), radio, {
        isLastSection: true,
      });

      radio.emit("logMessage", "\nLEGEND:\n");
      radio.emit(
        "logMessage",
        "  SUCCESSFUL calls executed and advanced the test",
      );
      radio.emit(
        "logMessage",
        "  IGNORED    calls failed but did not affect the test",
      );
      radio.emit(
        "logMessage",
        "  PASSED     invariants maintained system integrity",
      );
      radio.emit(
        "logMessage",
        "  FAILED     invariants indicate contract vulnerabilities",
      );
      if (computeTotalCount(statistics.invariant!.failed) > 0) {
        radio.emit(
          "logFailure",
          "\n! FAILED invariants require immediate attention as they indicate that your contract can enter an invalid state under certain conditions.",
        );
      }
      break;
    }

    case "test": {
      radio.emit("logMessage", "│ PROPERTY TEST CALLS");
      radio.emit("logMessage", "│");
      radio.emit("logMessage", `├─ ${SUCCESS_SYMBOL} PASSED`);
      logAsTree(Object.fromEntries(statistics.test!.successful), radio);

      radio.emit("logMessage", "│");
      radio.emit("logMessage", `├─ ${WARN_SYMBOL} DISCARDED`);
      logAsTree(Object.fromEntries(statistics.test!.discarded), radio);

      radio.emit("logMessage", "│");
      radio.emit("logMessage", `└─ ${FAIL_SYMBOL} FAILED`);
      logAsTree(Object.fromEntries(statistics.test!.failed), radio, {
        isLastSection: true,
      });

      radio.emit("logMessage", "\nLEGEND:\n");
      radio.emit(
        "logMessage",
        "  PASSED    properties verified for given inputs",
      );
      radio.emit(
        "logMessage",
        "  DISCARDED skipped due to invalid preconditions",
      );
      radio.emit(
        "logMessage",
        "  FAILED    property violations or unexpected behavior",
      );
      if (computeTotalCount(statistics.test!.failed) > 0) {
        radio.emit(
          "logFailure",
          "\n! FAILED tests indicate that your function properties don't hold for all inputs. Review the counterexamples above for debugging.",
        );
      }
      break;
    }
  }
};

/**
 * Displays a tree structure of data.
 * @param tree The object to display as a tree.
 * @param radio The event emitter for logging messages.
 * @param options Configuration options for tree display.
 */
const logAsTree = (
  tree: Record<string, any>,
  radio: EventEmitter,
  options: StatisticsTreeOptions = {},
): void => {
  const { isLastSection = false, baseIndent = "   " } = options;

  const printTree = (
    node: Record<string, any>,
    radioEmitter: EventEmitter,
    indent: string = baseIndent,
    isLastParent = true,
  ): void => {
    const keys = Object.keys(node);

    keys.forEach((key, index) => {
      const isLast = index === keys.length - 1;
      const connector = isLast ? "└─" : "├─";
      const nextIndent = indent + (isLastParent ? "   " : "│  ");
      const leadingChar = isLastSection ? " " : "│";

      if (typeof node[key] === "object" && node[key] !== null) {
        radioEmitter.emit(
          "logMessage",
          `${leadingChar} ${indent}${connector} ${ARROW} ${key}`,
        );
        printTree(node[key], radioEmitter, nextIndent, isLast);
      } else {
        const count = node[key] as number;
        radioEmitter.emit(
          "logMessage",
          `${leadingChar} ${indent}${connector} ${key}: x${count}`,
        );
      }
    });
  };

  printTree(tree, radio, baseIndent);
};

/**
 * Computes the total number of failures from a failure map.
 * @param failedMap Map containing failure counts by test name
 * @returns The sum of all failure counts
 */
const computeTotalCount = (failedMap: Map<string, number>): number => {
  let totalFailures = 0;
  for (const count of failedMap.values()) {
    totalFailures += count;
  }
  return totalFailures;
};
