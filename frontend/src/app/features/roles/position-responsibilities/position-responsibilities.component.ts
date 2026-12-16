import { Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { apiErrorMessage } from '../../../core/http-error';
import {
  ManagedRole,
  PermissionSummary,
  PositionAccess,
  UsersApiService,
} from '../../../core/users/users-api.service';
import { groupPermissions } from '../permission-labels';

interface PositionGroup {
  key: string;
  label: string;
  positions: PositionAccess[];
}

/** Rôle par défaut des employés : ses droits sont hérités par tous les postes. */
const EMPLOYEE_ROLE_CODE = 'EMPLOYEE';
const MAX_RESPONSIBILITIES = 30;

/**
 * Postes et responsabilités : deux employés du même rôle (ex. Employé) n'ont pas
 * les mêmes missions ni les mêmes droits selon leur poste (Développeur, Directeur technique...).
 */
@Component({
  selector: 'app-position-responsibilities',
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './position-responsibilities.component.html',
  styleUrl: './position-responsibilities.component.scss',
})
export class PositionResponsibilitiesComponent implements OnInit {
  private readonly api = inject(UsersApiService);
  readonly auth = inject(AuthService);

  readonly roles = input<ManagedRole[]>([]);
  readonly permissions = input<PermissionSummary[]>([]);
  readonly initialPositionId = input('');

  readonly positions = signal<PositionAccess[]>([]);
  readonly selectedId = signal('');
  readonly search = signal('');
  readonly draftResponsibilities = signal<string[]>([]);
  readonly draftPermissionIds = signal<string[]>([]);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');

  readonly newResponsibility = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.minLength(2), Validators.maxLength(300)],
  });

  readonly canManage = computed(() => this.auth.hasPermission('role.manage'));
  readonly selected = computed(() =>
    this.positions().find((position) => position.id === this.selectedId()),
  );

  readonly positionGroups = computed<PositionGroup[]>(() => {
    const query = this.search().trim().toLocaleLowerCase();
    const groups = new Map<string, PositionGroup>();

    for (const position of this.positions()) {
      const label = this.locationLabel(position);
      const searchable = `${position.title} ${label} ${position.employees
        .map((employee) => `${employee.firstName} ${employee.lastName}`)
        .join(' ')}`.toLocaleLowerCase();
      if (query && !searchable.includes(query)) continue;

      const key = position.department.id;
      const group = groups.get(key) ?? { key, label, positions: [] };
      group.positions.push(position);
      groups.set(key, group);
    }
    return [...groups.values()].sort((first, second) => first.label.localeCompare(second.label));
  });

  /** Rôles des occupants du poste (Employé par défaut s'il est vacant). */
  readonly inheritedRoles = computed<ManagedRole[]>(() => {
    const position = this.selected();
    if (!position) return [];
    const codes = new Set(position.employees.flatMap((employee) => employee.roles.map(({ code }) => code)));
    if (codes.size === 0) codes.add(EMPLOYEE_ROLE_CODE);
    return this.roles().filter((role) => codes.has(role.code));
  });

  /** Permission → nom du rôle qui la donne déjà : inutile de l'ajouter au poste. */
  readonly inheritedPermissions = computed(() => {
    const inherited = new Map<string, string>();
    for (const role of this.inheritedRoles()) {
      for (const permission of role.permissions) {
        if (!inherited.has(permission.id)) inherited.set(permission.id, role.name);
      }
    }
    return inherited;
  });

  readonly permissionGroups = computed(() => groupPermissions(this.permissions()));

  readonly hasChanges = computed(() => {
    const position = this.selected();
    if (!position) return false;
    const sameMissions =
      position.responsibilities.length === this.draftResponsibilities().length &&
      position.responsibilities.every((item, index) => item === this.draftResponsibilities()[index]);
    const saved = position.permissions.map(({ id }) => id).sort();
    const draft = [...this.draftPermissionIds()].sort();
    const samePermissions =
      saved.length === draft.length && saved.every((id, index) => id === draft[index]);
    return !sameMissions || !samePermissions;
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.listPositionAccess().subscribe({
      next: (positions) => {
        this.positions.set(positions);
        const preferred = this.selectedId() || this.initialPositionId();
        const selected = positions.find((position) => position.id === preferred) ?? positions[0];
        this.select(selected?.id ?? '');
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(apiErrorMessage(error, 'Impossible de charger les postes.'));
        this.loading.set(false);
      },
    });
  }

  onSearch(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
  }

  select(id: string): void {
    this.selectedId.set(id);
    const position = this.positions().find((candidate) => candidate.id === id);
    this.draftResponsibilities.set([...(position?.responsibilities ?? [])]);
    this.draftPermissionIds.set(position?.permissions.map(({ id: permissionId }) => permissionId) ?? []);
    this.newResponsibility.reset('');
    this.success.set('');
    this.error.set('');
  }

  addResponsibility(): void {
    const value = this.newResponsibility.value.trim().replace(/\s+/g, ' ');
    if (value.length < 2) {
      this.newResponsibility.markAsTouched();
      return;
    }
    const exists = this.draftResponsibilities().some(
      (item) => item.toLocaleLowerCase() === value.toLocaleLowerCase(),
    );
    if (exists) {
      this.error.set('Cette responsabilité existe déjà pour ce poste.');
      return;
    }
    if (this.draftResponsibilities().length >= MAX_RESPONSIBILITIES) {
      this.error.set(`Un poste peut avoir au maximum ${MAX_RESPONSIBILITIES} responsabilités.`);
      return;
    }
    this.draftResponsibilities.update((items) => [...items, value]);
    this.newResponsibility.reset('');
    this.error.set('');
    this.success.set('');
  }

  removeResponsibility(index: number): void {
    this.draftResponsibilities.update((items) => items.filter((_, position) => position !== index));
    this.success.set('');
  }

  isGranted(permissionId: string): boolean {
    return this.draftPermissionIds().includes(permissionId);
  }

  togglePermission(permissionId: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const current = new Set(this.draftPermissionIds());
    if (checked) current.add(permissionId);
    else current.delete(permissionId);
    this.draftPermissionIds.set([...current]);
    this.success.set('');
  }

  reset(): void {
    this.select(this.selectedId());
  }

  save(): void {
    const position = this.selected();
    if (!position || this.saving() || !this.hasChanges() || !this.canManage()) return;

    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    this.api
      .updatePositionAccess(position.id, {
        responsibilities: this.draftResponsibilities(),
        // Les droits déjà donnés par le rôle ne sont pas dupliqués sur le poste.
        permissionIds: this.draftPermissionIds().filter((id) => !this.inheritedPermissions().has(id)),
      })
      .subscribe({
        next: (updated) => {
          this.positions.update((positions) =>
            positions.map((candidate) => (candidate.id === updated.id ? updated : candidate)),
          );
          this.select(updated.id);
          this.success.set(`Les responsabilités du poste « ${updated.title} » ont été enregistrées.`);
          this.saving.set(false);
        },
        error: (error: unknown) => {
          this.error.set(apiErrorMessage(error, "L'enregistrement des responsabilités a échoué."));
          this.saving.set(false);
        },
      });
  }

  locationLabel(position: PositionAccess): string {
    return [position.company.name, position.branch?.name, position.department.name]
      .filter(Boolean)
      .join(' › ');
  }

  occupantsLabel(position: PositionAccess): string {
    const count = position.employees.length;
    if (count === 0) return 'Poste vacant';
    return `${count} employé${count > 1 ? 's' : ''}`;
  }
}
