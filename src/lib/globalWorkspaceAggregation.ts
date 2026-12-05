import type { WorkspaceAccess } from "@/lib/auth/workspace";
import { getClientWorkspaceMemberships } from "@/lib/clientWorkspaceAuthorization";

export type GlobalWorkspace = {
  id: string;
  name: string;
};

export type GlobalWorkspaceRosterEntry = {
  id: string;
  name: string | null;
};

export type GlobalWorkspaceOrganisation = {
  id: string;
  name: string;
  status: string;
};

export type GlobalWorkspaceRecord = {
  id: string;
  name: string;
  expiryDate: string | null;
  status: string;
};

export type GlobalWorkspaceTask = {
  id: string;
  title: string;
  dueDate: string | null;
  status: string;
  assignedToCurrentUser: boolean;
};

export type GlobalWorkspaceData = {
  records: GlobalWorkspaceRecord[];
  tasks: GlobalWorkspaceTask[];
};

export type GlobalOperationalItem = {
  identity: string;
  itemId: string;
  itemType: "record" | "task";
  title: string;
  date: string | null;
  status: string;
  workspaceId: string;
  workspaceName: string;
  href: string;
  assignedToCurrentUser?: boolean;
};

export type GlobalWorkspaceFailure = {
  workspaceId: string;
  workspaceName: string | null;
  status: "unavailable";
};

export function resolveGlobalWorkspaceRoster(
  memberships: Array<{ organisationId: string }>,
  organisations: GlobalWorkspaceOrganisation[],
): {
  workspaces: GlobalWorkspaceRosterEntry[];
  loadableWorkspaces: GlobalWorkspace[];
  failedWorkspaces: GlobalWorkspaceFailure[];
} {
  const membershipIds = [
    ...new Set(memberships.map(({ organisationId }) => organisationId)),
  ];
  const organisationsById = new Map(
    organisations.map((organisation) => [organisation.id, organisation]),
  );
  const workspaces: GlobalWorkspaceRosterEntry[] = [];
  const loadableWorkspaces: GlobalWorkspace[] = [];
  const failedWorkspaces: GlobalWorkspaceFailure[] = [];

  for (const id of membershipIds) {
    const organisation = organisationsById.get(id);
    if (organisation && organisation.status !== "active") continue;

    if (!organisation) {
      workspaces.push({ id, name: null });
      failedWorkspaces.push({
        workspaceId: id,
        workspaceName: null,
        status: "unavailable",
      });
      continue;
    }

    const workspace = { id, name: organisation.name };
    workspaces.push(workspace);
    loadableWorkspaces.push(workspace);
  }

  return { workspaces, loadableWorkspaces, failedWorkspaces };
}

export function getGlobalAggregationMemberships(access: WorkspaceAccess) {
  return getClientWorkspaceMemberships(access, {
    allowAdministrator: true,
  });
}

export async function aggregateGlobalWorkspaceData(
  workspaces: GlobalWorkspace[],
  loadWorkspace: (
    workspace: GlobalWorkspace,
  ) => Promise<GlobalWorkspaceData>,
): Promise<{
  complete: boolean;
  workspaces: GlobalWorkspaceRosterEntry[];
  items: GlobalOperationalItem[];
  failedWorkspaces: GlobalWorkspaceFailure[];
}> {
  const results = await Promise.all(
    workspaces.map(async (workspace) => {
      try {
        return {
          workspace,
          data: await loadWorkspace(workspace),
        };
      } catch {
        return { workspace, data: null };
      }
    }),
  );

  const items = new Map<string, GlobalOperationalItem>();
  const failedWorkspaces: GlobalWorkspaceFailure[] = [];

  for (const result of results) {
    const { workspace, data } = result;
    if (!data) {
      failedWorkspaces.push({
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        status: "unavailable",
      });
      continue;
    }

    const workspaceQuery = `workspace=${encodeURIComponent(workspace.id)}`;
    for (const record of data.records) {
      const identity = `${workspace.id}:record:${record.id}`;
      items.set(identity, {
        identity,
        itemId: record.id,
        itemType: "record",
        title: record.name,
        date: record.expiryDate,
        status: record.status,
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        href: `/client/records?${workspaceQuery}`,
      });
    }
    for (const task of data.tasks) {
      const identity = `${workspace.id}:task:${task.id}`;
      items.set(identity, {
        identity,
        itemId: task.id,
        itemType: "task",
        title: task.title,
        date: task.dueDate,
        status: task.status,
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        href: `/client/tasks?${workspaceQuery}`,
        assignedToCurrentUser: task.assignedToCurrentUser,
      });
    }
  }

  return {
    complete: failedWorkspaces.length === 0,
    workspaces: workspaces.map(({ id, name }) => ({ id, name })),
    items: [...items.values()],
    failedWorkspaces,
  };
}
