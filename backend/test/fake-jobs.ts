import type { JobDefinition, SendOptions } from '../src/core/jobs/jobs.types';

/** JobsService for e2e tests: records what is queued; a test runs the handlers itself. */
export class FakeJobs {
  readonly definitions = new Map<string, JobDefinition>();
  readonly sent: { name: string; data: object; options: SendOptions }[] = [];

  register<T extends object>(definition: JobDefinition<T>): void {
    this.definitions.set(
      definition.name,
      definition as unknown as JobDefinition,
    );
  }

  send(name: string, data: object, options: SendOptions = {}): Promise<void> {
    this.sent.push({ name, data, options });
    return Promise.resolve();
  }

  /** What the pg-boss worker does with one job. */
  async run(name: string, data: object = {}): Promise<void> {
    const definition = this.definitions.get(name);
    if (!definition) throw new Error(`job ${name} is not registered`);
    await definition.handle(definition.schema.parse(data));
  }
}
