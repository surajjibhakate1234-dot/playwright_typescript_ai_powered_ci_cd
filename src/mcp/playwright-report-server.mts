
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

type JsonObject = Record<string, unknown>;

interface FailedTest {
  title: string;
  file: string;
  project: string;
  status: string;
  durationMs: number;
  retry: number;
  error: string;
}

function asObject(value: unknown): JsonObject | undefined {
  if (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value)
  ) {
    return value as JsonObject;
  }

  return undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function formatError(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }

  if (Array.isArray(value)) {
    return value
      .map((item) => formatError(item))
      .filter(Boolean)
      .join('\n');
  }

  const errorObject = asObject(value);

  if (errorObject && typeof errorObject.message === 'string') {
    return errorObject.message;
  }

  return value ? JSON.stringify(value) : '';
}

function collectFailedTests(
  suites: unknown[],
  parentTitles: string[],
  output: FailedTest[]
): void {
  for (const suiteValue of suites) {
    const suite = asObject(suiteValue);

    if (!suite) continue;

    const suiteTitle = asString(suite.title);
    const currentTitles = suiteTitle
      ? [...parentTitles, suiteTitle]
      : parentTitles;

    for (const specValue of asArray(suite.specs)) {
      const spec = asObject(specValue);

      if (!spec) continue;

      const title = [
        ...currentTitles,
        asString(spec.title, '(untitled test)')
      ].join(' › ');

      const file = asString(spec.file, asString(suite.file));

      for (const testValue of asArray(spec.tests)) {
        const test = asObject(testValue);

        if (!test) continue;

        const project = asString(
          test.projectName,
          asString(test.projectId, 'unknown')
        );

        for (const resultValue of asArray(test.results)) {
          const result = asObject(resultValue);

          if (!result) continue;

          const status = asString(result.status, 'unknown');

          if (
            !['failed', 'timedOut', 'interrupted'].includes(status)
          ) {
            continue;
          }

          output.push({
            title,
            file,
            project,
            status,
            durationMs:
              typeof result.duration === 'number'
                ? result.duration
                : 0,
            retry:
              typeof result.retry === 'number'
                ? result.retry
                : 0,
            error: formatError(result.errors)
          });
        }
      }
    }

    collectFailedTests(
      asArray(suite.suites),
      currentTitles,
      output
    );
  }
}

async function createServer() {
  const server = new McpServer({
    name: 'playwright-report-server',
    version: '1.0.0'
  });

  server.registerTool(
    'get_failed_tests',
    {
      description:
        'Reads the Playwright JSON report and returns failed, timed-out, or interrupted test attempts.',
      inputSchema: z.object({})
    },
    async () => {
      try {
        const reportPath = resolve(
          process.cwd(),
          'test-results',
          'results.json'
        );

        const reportContent = await readFile(reportPath, 'utf-8');
        const report: unknown = JSON.parse(reportContent);
        const reportObject = asObject(report);

        if (!reportObject) {
          throw new Error('The Playwright report has an invalid format.');
        }

        const failedTests: FailedTest[] = [];

        collectFailedTests(
          asArray(reportObject.suites),
          [],
          failedTests
        );

        const message =
          failedTests.length === 0
            ? 'No failed, timed-out, or interrupted test attempts were found in the Playwright report.'
            : JSON.stringify(failedTests, null, 2);

        return {
          content: [
            {
              type: 'text',
              text: message
            }
          ]
        };
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text:
                error instanceof Error
                  ? error.message
                  : 'An unexpected error occurred while reading the Playwright report.'
            }
          ]
        };
      }
    }
  );

  return server;
}

await serveStdio(createServer);
