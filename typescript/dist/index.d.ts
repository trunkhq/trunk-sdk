type Cpu = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31 | 32 | 33 | 34 | 35 | 36 | 37 | 38 | 39 | 40 | 41 | 42 | 43 | 44 | 45 | 46 | 47 | 48 | 49 | 50 | 51 | 52 | 53 | 54 | 55 | 56 | 57 | 58 | 59 | 60 | 61 | 62 | 63 | 64;
type Runner = `linux_${'x86' | 'arm'}_${Cpu}vcpus`;
type Catalog = {
    readonly [K in Runner]: K;
};
type Variables = Record<string, string>;
type Options = {
    environmentVariables?: Variables;
    workingDirectory?: string;
};
type Step = Options & {
    name: string;
} & ({
    kind: 'checkout';
} | {
    kind: 'run';
    command: string;
});
type Settings = Options & {
    runner?: Runner;
    steps: Step[];
};
declare class Steps {
    #private;
    static read(value: Steps): Settings;
    runner(id: Runner): this;
    environmentVariables(values: Variables): this;
    workingDirectory(path: string): this;
    checkout(name?: string): this;
    run(command: string): this;
    run(name: string, command: string, options?: Options): this;
}
declare class Environment extends Steps {
    readonly image: string;
    constructor(image: string);
}
type JobCache = {
    key: string;
    paths: readonly string[];
};
declare class Job extends Steps {
    #private;
    readonly name: string;
    static caches(job: Job): JobCache[];
    cache(declaration: JobCache): this;
    environment?: Environment;
    constructor(name: string);
    using(environment: Environment): this;
}
type Stages = [Branch, ...Branch[]][];
declare class Branch {
    readonly stages: Stages;
    readonly id?: string | undefined;
    constructor(stages: Stages, id?: string | undefined);
    next(...branches: [Branch, ...Branch[]]): Branch;
}
type Trigger = 'proposed' | 'landed' | 'cleanup';
type State = 'draft' | 'open';
declare class Workflow {
    readonly name: string;
    readonly triggers: Trigger[];
    readonly services: string[];
    readonly stages: Stages;
    state?: State;
    environment?: Environment;
    isRequired: boolean;
    constructor(name: string);
    private on;
    onProposed(): this;
    onLanded(): this;
    onCleanup(): this;
    private only;
    onlyDraft(): this;
    onlyOpen(): this;
    service(name: string): this;
    required(): this;
    using(environment: Environment): this;
    next(...branches: [Branch, ...Branch[]]): this;
}
interface JobPlan extends Options {
    caches?: JobCache[];
    name: string;
    image: string;
    runner: Runner;
    needs: string[];
    steps: Step[];
}
declare function resolveWorkflow(workflow: Workflow, jobs: Record<string, Job>): {
    name: string;
    triggers: Trigger[];
    state: State | undefined;
    required: boolean;
    services: string[];
    jobs: {
        [k: string]: JobPlan;
    };
};
type Entries<T> = Record<string, T>;
type References<J> = {
    readonly [K in keyof J]: Branch;
};
interface Definition<E extends Entries<Environment>, J extends Entries<Job>> {
    environments?: (context: {
        container: (image: string) => Environment;
        runner: Catalog;
    }) => E;
    jobs: (context: {
        job: (name: string) => Job;
        environments: E;
        runner: Catalog;
    }) => J;
    workflows: (context: {
        workflow: (name: string) => Workflow;
        environments: E;
        jobs: References<J>;
        parallel: (...branches: [Branch, ...Branch[]]) => Branch;
    }) => Entries<Workflow>;
}
type Configuration = {
    ci?: {
        workflows: Entries<ReturnType<typeof resolveWorkflow>>;
    };
};
export declare function defineConfig<E extends Entries<Environment> = {}, J extends Entries<Job> = {}>(definition: {
    ci?: Definition<E, J>;
}): Configuration;
export {};
