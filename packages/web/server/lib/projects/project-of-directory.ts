import type { PlatformPath } from 'node:path';

type RegisteredProject = { id: string; path: string };

export const createProjectIdOfDirectory = ({ listProjects, realpath, path }: {
  listProjects: () => Promise<RegisteredProject[]>;
  realpath: (target: string) => Promise<string>;
  path: Pick<PlatformPath, 'resolve'>;
}) => {
  const realOf = (target: string) => realpath(target).catch(() => null);
  return async (directory: string) => {
    const projects = await listProjects();
    const wanted = path.resolve(directory);
    const direct = projects.find((project) => path.resolve(project.path) === wanted);
    if (direct) return direct.id;
    const wantedReal = await realOf(wanted);
    if (!wantedReal) return null;
    for (const project of projects) {
      if (await realOf(path.resolve(project.path)) === wantedReal) return project.id;
    }
    return null;
  };
};
