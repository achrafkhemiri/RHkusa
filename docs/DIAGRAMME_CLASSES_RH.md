# Diagramme de classes — Projet RH (état actuel)

Généré à partir de `backend/prisma/schema.prisma` (MongoDB / Prisma) : **32 classes**, 0 types embarqués, 14 énumérations, 48 associations.
Toutes les classes, tous les attributs et toutes les relations sont listés.

## Comment lire ce document

- Chaque classe est une boîte : nom en haut, attributs en dessous.
- `+ nom : Type` → `Type?` = optionnel, `Type[]` = liste.
- Marqueurs : `«PK»` clé primaire, `«unique»`, `«défaut x»` valeur par défaut, `«FK → Classe»` clé étrangère, `«auto-maj»` mis à jour automatiquement, `«composé»` objet embarqué.
- Relations : `A "x" ──── "y" B` signifie : **un B est lié à x A**, et **un A est lié à y B**.
  Multiplicités : `1` = exactement un, `0..1` = zéro ou un, `0..*` = plusieurs.
  Entre crochets : `[champ dans A / B.champ inverse]`.
- `◆──` = composition (l'objet embarqué fait partie de la classe).

## Domaines

1. **Sécurité & Authentification** : User, Role, Permission, UserRole, RolePermission, RefreshToken
2. **Organisation** : Company, Branch, Department, Team, Position
3. **Personnel (dossier employé)** : Employee, EmploymentContract, EmployeeDocument, EmployeeHistory
4. **Congés** : LeaveType, LeaveBalance, LeaveRequest
5. **Attestations & Notifications** : CertificateTemplate, Notification
6. **Paie** : SalarySetting, PayrollPeriod, PayrollEntry, PayrollItem
7. **Comptabilité** : Account, Journal, JournalEntry, JournalLine, FinancialMovement
8. **Juridique** : LegalRecord, LegalDocument, LegalDeadline

---

## 1. Sécurité & Authentification

### User

```
┌────────────────────────────────────────┐
│ User                                   │
├────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»       │
│ + email : String  «unique»             │
│ + passwordHash : String                │
│ + status : UserStatus  «défaut ACTIVE» │
│ + createdAt : DateTime  «défaut now()» │
│ + updatedAt : DateTime  «auto-maj»     │
└────────────────────────────────────────┘

Relations :
  User "1" ──── "0..*" UserRole   [roles / UserRole.user] (côté inverse)
  User "0..1" ──── "0..1" Employee   [employee / Employee.user] (côté inverse)
  User "1" ──── "0..*" RefreshToken   [refreshTokens / RefreshToken.user] (côté inverse)
  User "0..1" ──── "0..*" LeaveRequest   [reviewedLeaveRequests / LeaveRequest.reviewer] (côté inverse, relation "LeaveRequestReviewer")
  User "1" ──── "0..*" Notification   [notifications / Notification.user] (côté inverse)
  User "1" ──── "0..*" EmployeeDocument   [uploadedDocuments / EmployeeDocument.uploadedBy] (côté inverse, relation "EmployeeDocumentUploader")
  User "0..1" ──── "0..*" EmployeeHistory   [employeeHistoryEvents / EmployeeHistory.actor] (côté inverse, relation "EmployeeHistoryActor")
  User "0..1" ──── "0..*" SalarySetting   [createdSalarySettings / SalarySetting.createdBy] (côté inverse, relation "SalarySettingCreator")
  User "0..1" ──── "0..*" PayrollPeriod   [createdPayrollPeriods / PayrollPeriod.createdBy] (côté inverse, relation "PayrollPeriodCreator")
  User "0..1" ──── "0..*" PayrollPeriod   [validatedPayrolls / PayrollPeriod.validatedBy] (côté inverse, relation "PayrollPeriodValidator")
  User "1" ──── "0..*" PayrollItem   [createdPayrollItems / PayrollItem.createdBy] (côté inverse, relation "PayrollItemCreator")
  User "1" ──── "0..*" JournalEntry   [createdJournalEntries / JournalEntry.createdBy] (côté inverse, relation "JournalEntryCreator")
  User "0..1" ──── "0..*" JournalEntry   [postedJournalEntries / JournalEntry.postedBy] (côté inverse, relation "JournalEntryPoster")
  User "1" ──── "0..*" FinancialMovement   [createdMovements / FinancialMovement.createdBy] (côté inverse)
  User "1" ──── "0..*" LegalRecord   [createdLegalRecords / LegalRecord.createdBy] (côté inverse, relation "LegalRecordCreator")
  User "1" ──── "0..*" LegalDocument   [uploadedLegalDocuments / LegalDocument.uploadedBy] (côté inverse, relation "LegalDocumentUploader")
  User "1" ──── "0..*" LegalDeadline   [createdLegalDeadlines / LegalDeadline.createdBy] (côté inverse, relation "LegalDeadlineCreator")
```

### Role

```
┌────────────────────────────────────────┐
│ Role                                   │
├────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»       │
│ + code : String  «unique»              │
│ + name : String                        │
│ + createdAt : DateTime  «défaut now()» │
│ + updatedAt : DateTime  «auto-maj»     │
└────────────────────────────────────────┘

Relations :
  Role "1" ──── "0..*" UserRole   [users / UserRole.role] (côté inverse)
  Role "1" ──── "0..*" RolePermission   [permissions / RolePermission.role] (côté inverse)
```

### Permission

```
┌────────────────────────────────────────┐
│ Permission                             │
├────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»       │
│ + code : String  «unique»              │
│ + description : String?                │
│ + createdAt : DateTime  «défaut now()» │
│ + updatedAt : DateTime  «auto-maj»     │
└────────────────────────────────────────┘

Relations :
  Permission "1" ──── "0..*" RolePermission   [roles / RolePermission.permission] (côté inverse)
```

### UserRole

```
┌──────────────────────────────────┐
│ UserRole                         │
├──────────────────────────────────┤
│ + id : String  «PK, défaut uuid» │
│ + userId : String  «FK → User»   │
│ + roleId : String  «FK → Role»   │
└──────────────────────────────────┘

Relations :
  UserRole "0..*" ──── "1" User   [user / User.roles] (porte la FK userId)
  UserRole "0..*" ──── "1" Role   [role / Role.users] (porte la FK roleId)

Contraintes :
  @@unique([userId, roleId])
```

### RolePermission

```
┌────────────────────────────────────────────┐
│ RolePermission                             │
├────────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»           │
│ + roleId : String  «FK → Role»             │
│ + permissionId : String  «FK → Permission» │
└────────────────────────────────────────────┘

Relations :
  RolePermission "0..*" ──── "1" Role   [role / Role.permissions] (porte la FK roleId)
  RolePermission "0..*" ──── "1" Permission   [permission / Permission.roles] (porte la FK permissionId)

Contraintes :
  @@unique([roleId, permissionId])
```

### RefreshToken

```
┌────────────────────────────────────────┐
│ RefreshToken                           │
├────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»       │
│ + tokenHash : String  «unique»         │
│ + userId : String  «FK → User»         │
│ + expiresAt : DateTime                 │
│ + revokedAt : DateTime?                │
│ + createdAt : DateTime  «défaut now()» │
└────────────────────────────────────────┘

Relations :
  RefreshToken "0..*" ──── "1" User   [user / User.refreshTokens] (porte la FK userId)
```

---

## 2. Organisation

### Company

```
┌────────────────────────────────────────┐
│ Company                                │
├────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»       │
│ + code : String  «unique»              │
│ + name : String                        │
│ + address : String?                    │
│ + phone : String?                      │
│ + createdAt : DateTime  «défaut now()» │
│ + updatedAt : DateTime  «auto-maj»     │
└────────────────────────────────────────┘

Relations :
  Company "1" ──── "0..*" Branch   [branches / Branch.company] (côté inverse)
  Company "1" ──── "0..*" Department   [departments / Department.company] (côté inverse)
```

### Branch

```
┌────────────────────────────────────────┐
│ Branch                                 │
├────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»       │
│ + code : String                        │
│ + name : String                        │
│ + address : String?                    │
│ + companyId : String  «FK → Company»   │
│ + createdAt : DateTime  «défaut now()» │
│ + updatedAt : DateTime  «auto-maj»     │
└────────────────────────────────────────┘

Relations :
  Branch "0..*" ──── "1" Company   [company / Company.branches] (porte la FK companyId)
  Branch "0..1" ──── "0..*" Department   [departments / Department.branch] (côté inverse)

Contraintes :
  @@unique([companyId, code])
```

### Department

```
┌────────────────────────────────────────┐
│ Department                             │
├────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»       │
│ + code : String                        │
│ + name : String                        │
│ + companyId : String  «FK → Company»   │
│ + branchId : String?  «FK → Branch»    │
│ + createdAt : DateTime  «défaut now()» │
│ + updatedAt : DateTime  «auto-maj»     │
└────────────────────────────────────────┘

Relations :
  Department "0..*" ──── "1" Company   [company / Company.departments] (porte la FK companyId)
  Department "0..*" ──── "0..1" Branch   [branch / Branch.departments] (porte la FK branchId)
  Department "1" ──── "0..*" Team   [teams / Team.department] (côté inverse)
  Department "1" ──── "0..*" Position   [positions / Position.department] (côté inverse)

Contraintes :
  @@unique([companyId, code])
```

### Team

```
┌────────────────────────────────────────────┐
│ Team                                       │
├────────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»           │
│ + code : String                            │
│ + name : String                            │
│ + departmentId : String  «FK → Department» │
│ + createdAt : DateTime  «défaut now()»     │
│ + updatedAt : DateTime  «auto-maj»         │
└────────────────────────────────────────────┘

Relations :
  Team "0..*" ──── "1" Department   [department / Department.teams] (porte la FK departmentId)
  Team "0..1" ──── "0..*" Position   [positions / Position.team] (côté inverse)

Contraintes :
  @@unique([departmentId, code])
```

### Position

```
┌───────────────────────────────────────────────┐
│ Position                                      │
├───────────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»              │
│ + code : String                               │
│ + title : String                              │
│ + departmentId : String  «FK → Department»    │
│ + teamId : String?  «FK → Team»               │
│ + parentPositionId : String?  «FK → Position» │
│ + createdAt : DateTime  «défaut now()»        │
│ + updatedAt : DateTime  «auto-maj»            │
└───────────────────────────────────────────────┘

Relations :
  Position "0..*" ──── "1" Department   [department / Department.positions] (porte la FK departmentId)
  Position "0..*" ──── "0..1" Team   [team / Team.positions] (porte la FK teamId)
  Position "0..*" ──── "0..1" Position   [parentPosition / Position.childPositions] (porte la FK parentPositionId, relation "PositionHierarchy", onDelete NoAction)
  Position "0..1" ──── "0..*" Position   [childPositions / Position.parentPosition] (côté inverse, relation "PositionHierarchy")
  Position "0..1" ──── "0..*" Employee   [employees / Employee.position] (côté inverse)

Contraintes :
  @@unique([departmentId, code])
```

---

## 3. Personnel (dossier employé)

### Employee

```
┌────────────────────────────────────────────┐
│ Employee                                   │
├────────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»           │
│ + employeeNumber : String  «unique»        │
│ + firstName : String                       │
│ + lastName : String                        │
│ + email : String?                          │
│ + phone : String?                          │
│ + address : String?                        │
│ + status : EmployeeStatus  «défaut ACTIVE» │
│ + hiredAt : DateTime?                      │
│ + userId : String?  «unique, FK → User»    │
│ + positionId : String?  «FK → Position»    │
│ + createdAt : DateTime  «défaut now()»     │
│ + updatedAt : DateTime  «auto-maj»         │
└────────────────────────────────────────────┘

Relations :
  Employee "0..1" ──── "0..1" User   [user / User.employee] (porte la FK userId)
  Employee "0..*" ──── "0..1" Position   [position / Position.employees] (porte la FK positionId, onDelete NoAction)
  Employee "1" ──── "0..*" LeaveRequest   [leaveRequests / LeaveRequest.employee] (côté inverse)
  Employee "1" ──── "0..*" LeaveBalance   [leaveBalances / LeaveBalance.employee] (côté inverse)
  Employee "1" ──── "0..*" EmploymentContract   [contracts / EmploymentContract.employee] (côté inverse)
  Employee "1" ──── "0..*" EmployeeDocument   [documents / EmployeeDocument.employee] (côté inverse)
  Employee "1" ──── "0..*" EmployeeHistory   [history / EmployeeHistory.employee] (côté inverse)
  Employee "1" ──── "0..*" SalarySetting   [salarySettings / SalarySetting.employee] (côté inverse)
  Employee "1" ──── "0..*" PayrollEntry   [payrollEntries / PayrollEntry.employee] (côté inverse)
```

### EmploymentContract

```
┌─────────────────────────────────────────────────────┐
│ EmploymentContract                                  │
├─────────────────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»                    │
│ + employeeId : String  «FK → Employee»              │
│ + reference : String                                │
│ + contractType : String                             │
│ + startDate : DateTime                              │
│ + endDate : DateTime?                               │
│ + trialPeriodEnd : DateTime?                        │
│ + weeklyHours : Float?                              │
│ + status : EmploymentContractStatus  «défaut DRAFT» │
│ + notes : String?                                   │
│ + createdAt : DateTime  «défaut now()»              │
│ + updatedAt : DateTime  «auto-maj»                  │
└─────────────────────────────────────────────────────┘

Relations :
  EmploymentContract "0..*" ──── "1" Employee   [employee / Employee.contracts] (porte la FK employeeId)

Contraintes :
  @@unique([employeeId, reference])
  @@index([employeeId, startDate])
```

### EmployeeDocument

```
┌────────────────────────────────────────┐
│ EmployeeDocument                       │
├────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»       │
│ + employeeId : String  «FK → Employee» │
│ + uploadedById : String  «FK → User»   │
│ + originalName : String                │
│ + storageKey : String  «unique»        │
│ + mimeType : String                    │
│ + sizeBytes : Int                      │
│ + createdAt : DateTime  «défaut now()» │
└────────────────────────────────────────┘

Relations :
  EmployeeDocument "0..*" ──── "1" Employee   [employee / Employee.documents] (porte la FK employeeId)
  EmployeeDocument "0..*" ──── "1" User   [uploadedBy / User.uploadedDocuments] (porte la FK uploadedById, relation "EmployeeDocumentUploader")

Contraintes :
  @@index([employeeId, createdAt])
```

### EmployeeHistory

```
┌────────────────────────────────────────┐
│ EmployeeHistory                        │
├────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»       │
│ + employeeId : String  «FK → Employee» │
│ + actorId : String?  «FK → User»       │
│ + type : EmployeeHistoryType           │
│ + description : String                 │
│ + createdAt : DateTime  «défaut now()» │
└────────────────────────────────────────┘

Relations :
  EmployeeHistory "0..*" ──── "1" Employee   [employee / Employee.history] (porte la FK employeeId)
  EmployeeHistory "0..*" ──── "0..1" User   [actor / User.employeeHistoryEvents] (porte la FK actorId, relation "EmployeeHistoryActor")

Contraintes :
  @@index([employeeId, createdAt])
```

---

## 4. Congés

### LeaveType

```
┌──────────────────────────────────────────┐
│ LeaveType                                │
├──────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»         │
│ + code : String  «unique»                │
│ + name : String                          │
│ + description : String?                  │
│ + isPaid : Boolean  «défaut true»        │
│ + tracksBalance : Boolean  «défaut true» │
│ + isActive : Boolean  «défaut true»      │
│ + createdAt : DateTime  «défaut now()»   │
│ + updatedAt : DateTime  «auto-maj»       │
└──────────────────────────────────────────┘

Relations :
  LeaveType "1" ──── "0..*" LeaveRequest   [requests / LeaveRequest.leaveType] (côté inverse)
  LeaveType "1" ──── "0..*" LeaveBalance   [balances / LeaveBalance.leaveType] (côté inverse)
```

### LeaveBalance

```
┌──────────────────────────────────────────┐
│ LeaveBalance                             │
├──────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»         │
│ + employeeId : String  «FK → Employee»   │
│ + leaveTypeId : String  «FK → LeaveType» │
│ + year : Int                             │
│ + entitledDays : Int                     │
│ + usedDays : Int  «défaut 0»             │
│ + createdAt : DateTime  «défaut now()»   │
│ + updatedAt : DateTime  «auto-maj»       │
└──────────────────────────────────────────┘

Relations :
  LeaveBalance "0..*" ──── "1" Employee   [employee / Employee.leaveBalances] (porte la FK employeeId)
  LeaveBalance "0..*" ──── "1" LeaveType   [leaveType / LeaveType.balances] (porte la FK leaveTypeId)

Contraintes :
  @@unique([employeeId, leaveTypeId, year])
```

### LeaveRequest

```
┌─────────────────────────────────────────────────┐
│ LeaveRequest                                    │
├─────────────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»                │
│ + employeeId : String  «FK → Employee»          │
│ + leaveTypeId : String  «FK → LeaveType»        │
│ + startDate : DateTime                          │
│ + endDate : DateTime                            │
│ + requestedDays : Int                           │
│ + reason : String                               │
│ + status : LeaveRequestStatus  «défaut PENDING» │
│ + reviewerId : String?  «FK → User»             │
│ + reviewerNote : String?                        │
│ + reviewedAt : DateTime?                        │
│ + createdAt : DateTime  «défaut now()»          │
│ + updatedAt : DateTime  «auto-maj»              │
└─────────────────────────────────────────────────┘

Relations :
  LeaveRequest "0..*" ──── "1" Employee   [employee / Employee.leaveRequests] (porte la FK employeeId)
  LeaveRequest "0..*" ──── "1" LeaveType   [leaveType / LeaveType.requests] (porte la FK leaveTypeId)
  LeaveRequest "0..*" ──── "0..1" User   [reviewer / User.reviewedLeaveRequests] (porte la FK reviewerId, relation "LeaveRequestReviewer")

Contraintes :
  @@index([employeeId, startDate, endDate])
  @@index([status, startDate])
```

---

## 5. Attestations & Notifications

### CertificateTemplate

```
┌────────────────────────────────────────┐
│ CertificateTemplate                    │
├────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»       │
│ + code : String  «unique»              │
│ + name : String                        │
│ + description : String?                │
│ + body : String                        │
│ + isActive : Boolean  «défaut true»    │
│ + createdById : String?                │
│ + updatedById : String?                │
│ + createdAt : DateTime  «défaut now()» │
│ + updatedAt : DateTime  «auto-maj»     │
└────────────────────────────────────────┘
```

### Notification

```
┌────────────────────────────────────────┐
│ Notification                           │
├────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»       │
│ + userId : String  «FK → User»         │
│ + type : NotificationType              │
│ + title : String                       │
│ + message : String                     │
│ + entityId : String?                   │
│ + readAt : DateTime?                   │
│ + createdAt : DateTime  «défaut now()» │
└────────────────────────────────────────┘

Relations :
  Notification "0..*" ──── "1" User   [user / User.notifications] (porte la FK userId)

Contraintes :
  @@index([userId, readAt, createdAt])
```

---

## 6. Paie

### SalarySetting

```
┌────────────────────────────────────────┐
│ SalarySetting                          │
├────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»       │
│ + employeeId : String  «FK → Employee» │
│ + monthlyGrossSalaryMillimes : Int     │
│ + effectiveFrom : DateTime             │
│ + createdById : String?  «FK → User»   │
│ + createdAt : DateTime  «défaut now()» │
└────────────────────────────────────────┘

Relations :
  SalarySetting "0..*" ──── "1" Employee   [employee / Employee.salarySettings] (porte la FK employeeId)
  SalarySetting "0..*" ──── "0..1" User   [createdBy / User.createdSalarySettings] (porte la FK createdById, relation "SalarySettingCreator")

Contraintes :
  @@unique([employeeId, effectiveFrom])
```

### PayrollPeriod

```
┌───────────────────────────────────────────────┐
│ PayrollPeriod                                 │
├───────────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»              │
│ + year : Int                                  │
│ + month : Int                                 │
│ + startDate : DateTime                        │
│ + endDate : DateTime                          │
│ + status : PayrollPeriodStatus  «défaut OPEN» │
│ + createdById : String?  «FK → User»          │
│ + validatedById : String?  «FK → User»        │
│ + validatedAt : DateTime?                     │
│ + createdAt : DateTime  «défaut now()»        │
│ + updatedAt : DateTime  «auto-maj»            │
└───────────────────────────────────────────────┘

Relations :
  PayrollPeriod "0..*" ──── "0..1" User   [createdBy / User.createdPayrollPeriods] (porte la FK createdById, relation "PayrollPeriodCreator")
  PayrollPeriod "0..*" ──── "0..1" User   [validatedBy / User.validatedPayrolls] (porte la FK validatedById, relation "PayrollPeriodValidator")
  PayrollPeriod "1" ──── "0..*" PayrollEntry   [entries / PayrollEntry.period] (côté inverse)

Contraintes :
  @@unique([year, month])
```

### PayrollEntry

```
┌───────────────────────────────────────────┐
│ PayrollEntry                              │
├───────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»          │
│ + periodId : String  «FK → PayrollPeriod» │
│ + employeeId : String  «FK → Employee»    │
│ + baseSalaryMillimes : Int                │
│ + otherEarningsMillimes : Int  «défaut 0» │
│ + grossSalaryMillimes : Int               │
│ + deductionsMillimes : Int  «défaut 0»    │
│ + netSalaryMillimes : Int                 │
│ + createdAt : DateTime  «défaut now()»    │
└───────────────────────────────────────────┘

Relations :
  PayrollEntry "0..*" ──── "1" PayrollPeriod   [period / PayrollPeriod.entries] (porte la FK periodId)
  PayrollEntry "0..*" ──── "1" Employee   [employee / Employee.payrollEntries] (porte la FK employeeId)
  PayrollEntry "1" ──── "0..*" PayrollItem   [items / PayrollItem.entry] (côté inverse)

Contraintes :
  @@unique([periodId, employeeId])
  @@index([employeeId, periodId])
```

### PayrollItem

```
┌─────────────────────────────────────────┐
│ PayrollItem                             │
├─────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»        │
│ + entryId : String  «FK → PayrollEntry» │
│ + type : PayrollItemType                │
│ + label : String                        │
│ + amountMillimes : Int                  │
│ + createdById : String  «FK → User»     │
│ + createdAt : DateTime  «défaut now()»  │
└─────────────────────────────────────────┘

Relations :
  PayrollItem "0..*" ──── "1" PayrollEntry   [entry / PayrollEntry.items] (porte la FK entryId)
  PayrollItem "0..*" ──── "1" User   [createdBy / User.createdPayrollItems] (porte la FK createdById, relation "PayrollItemCreator")

Contraintes :
  @@index([entryId, createdAt])
```

---

## 7. Comptabilité

### Account

```
┌────────────────────────────────────────┐
│ Account                                │
├────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»       │
│ + code : String  «unique»              │
│ + name : String                        │
│ + category : AccountCategory           │
│ + description : String?                │
│ + isActive : Boolean  «défaut true»    │
│ + createdAt : DateTime  «défaut now()» │
│ + updatedAt : DateTime  «auto-maj»     │
└────────────────────────────────────────┘

Relations :
  Account "1" ──── "0..*" JournalLine   [journalLines / JournalLine.account] (côté inverse)
  Account "1" ──── "0..*" FinancialMovement   [debitMovements / FinancialMovement.debitAccount] (côté inverse, relation "MovementDebitAccount")
  Account "1" ──── "0..*" FinancialMovement   [creditMovements / FinancialMovement.creditAccount] (côté inverse, relation "MovementCreditAccount")
```

### Journal

```
┌────────────────────────────────────────┐
│ Journal                                │
├────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»       │
│ + code : String  «unique»              │
│ + name : String                        │
│ + description : String?                │
│ + isActive : Boolean  «défaut true»    │
│ + createdAt : DateTime  «défaut now()» │
│ + updatedAt : DateTime  «auto-maj»     │
└────────────────────────────────────────┘

Relations :
  Journal "1" ──── "0..*" JournalEntry   [entries / JournalEntry.journal] (côté inverse)
  Journal "1" ──── "0..*" FinancialMovement   [movements / FinancialMovement.journal] (côté inverse)
```

### JournalEntry

```
┌───────────────────────────────────────────────┐
│ JournalEntry                                  │
├───────────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»              │
│ + journalId : String  «FK → Journal»          │
│ + reference : String                          │
│ + description : String                        │
│ + entryDate : DateTime                        │
│ + status : JournalEntryStatus  «défaut DRAFT» │
│ + createdById : String  «FK → User»           │
│ + postedById : String?  «FK → User»           │
│ + postedAt : DateTime?                        │
│ + createdAt : DateTime  «défaut now()»        │
│ + updatedAt : DateTime  «auto-maj»            │
└───────────────────────────────────────────────┘

Relations :
  JournalEntry "0..*" ──── "1" Journal   [journal / Journal.entries] (porte la FK journalId)
  JournalEntry "0..*" ──── "1" User   [createdBy / User.createdJournalEntries] (porte la FK createdById, relation "JournalEntryCreator")
  JournalEntry "0..*" ──── "0..1" User   [postedBy / User.postedJournalEntries] (porte la FK postedById, relation "JournalEntryPoster")
  JournalEntry "1" ──── "0..*" JournalLine   [lines / JournalLine.entry] (côté inverse)
  JournalEntry "1" ──── "0..1" FinancialMovement   [movement / FinancialMovement.journalEntry] (côté inverse)

Contraintes :
  @@unique([journalId, reference])
  @@index([entryDate, status])
```

### JournalLine

```
┌─────────────────────────────────────────┐
│ JournalLine                             │
├─────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»        │
│ + entryId : String  «FK → JournalEntry» │
│ + accountId : String  «FK → Account»    │
│ + description : String?                 │
│ + debitMillimes : Int  «défaut 0»       │
│ + creditMillimes : Int  «défaut 0»      │
│ + position : Int                        │
│ + createdAt : DateTime  «défaut now()»  │
└─────────────────────────────────────────┘

Relations :
  JournalLine "0..*" ──── "1" JournalEntry   [entry / JournalEntry.lines] (porte la FK entryId)
  JournalLine "0..*" ──── "1" Account   [account / Account.journalLines] (porte la FK accountId)

Contraintes :
  @@index([entryId, position])
```

### FinancialMovement

```
┌────────────────────────────────────────────────────────┐
│ FinancialMovement                                      │
├────────────────────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»                       │
│ + type : FinancialMovementType                         │
│ + reference : String  «unique»                         │
│ + description : String                                 │
│ + counterparty : String?                               │
│ + transactionDate : DateTime                           │
│ + amountMillimes : Int                                 │
│ + journalId : String  «FK → Journal»                   │
│ + debitAccountId : String  «FK → Account»              │
│ + creditAccountId : String  «FK → Account»             │
│ + journalEntryId : String  «unique, FK → JournalEntry» │
│ + createdById : String  «FK → User»                    │
│ + createdAt : DateTime  «défaut now()»                 │
└────────────────────────────────────────────────────────┘

Relations :
  FinancialMovement "0..*" ──── "1" Journal   [journal / Journal.movements] (porte la FK journalId)
  FinancialMovement "0..*" ──── "1" Account   [debitAccount / Account.debitMovements] (porte la FK debitAccountId, relation "MovementDebitAccount")
  FinancialMovement "0..*" ──── "1" Account   [creditAccount / Account.creditMovements] (porte la FK creditAccountId, relation "MovementCreditAccount")
  FinancialMovement "0..1" ──── "1" JournalEntry   [journalEntry / JournalEntry.movement] (porte la FK journalEntryId)
  FinancialMovement "0..*" ──── "1" User   [createdBy / User.createdMovements] (porte la FK createdById)

Contraintes :
  @@index([type, transactionDate])
```

---

## 8. Juridique

### LegalRecord

```
┌───────────────────────────────────────────────┐
│ LegalRecord                                   │
├───────────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»              │
│ + type : LegalRecordType                      │
│ + reference : String  «unique»                │
│ + title : String                              │
│ + counterparty : String?                      │
│ + description : String?                       │
│ + startDate : DateTime?                       │
│ + endDate : DateTime?                         │
│ + status : LegalRecordStatus  «défaut ACTIVE» │
│ + createdById : String  «FK → User»           │
│ + createdAt : DateTime  «défaut now()»        │
│ + updatedAt : DateTime  «auto-maj»            │
└───────────────────────────────────────────────┘

Relations :
  LegalRecord "0..*" ──── "1" User   [createdBy / User.createdLegalRecords] (porte la FK createdById, relation "LegalRecordCreator")
  LegalRecord "1" ──── "0..*" LegalDocument   [documents / LegalDocument.record] (côté inverse)
  LegalRecord "0..1" ──── "0..*" LegalDeadline   [deadlines / LegalDeadline.record] (côté inverse)

Contraintes :
  @@index([type, status])
```

### LegalDocument

```
┌─────────────────────────────────────────┐
│ LegalDocument                           │
├─────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»        │
│ + recordId : String  «FK → LegalRecord» │
│ + uploadedById : String  «FK → User»    │
│ + originalName : String                 │
│ + storageKey : String  «unique»         │
│ + mimeType : String                     │
│ + sizeBytes : Int                       │
│ + createdAt : DateTime  «défaut now()»  │
└─────────────────────────────────────────┘

Relations :
  LegalDocument "0..*" ──── "1" LegalRecord   [record / LegalRecord.documents] (porte la FK recordId)
  LegalDocument "0..*" ──── "1" User   [uploadedBy / User.uploadedLegalDocuments] (porte la FK uploadedById, relation "LegalDocumentUploader")

Contraintes :
  @@index([recordId, createdAt])
```

### LegalDeadline

```
┌───────────────────────────────────────────────┐
│ LegalDeadline                                 │
├───────────────────────────────────────────────┤
│ + id : String  «PK, défaut uuid»              │
│ + recordId : String?  «FK → LegalRecord»      │
│ + title : String                              │
│ + description : String?                       │
│ + dueDate : DateTime                          │
│ + status : LegalDeadlineStatus  «défaut OPEN» │
│ + alertSentAt : DateTime?                     │
│ + createdById : String  «FK → User»           │
│ + createdAt : DateTime  «défaut now()»        │
│ + updatedAt : DateTime  «auto-maj»            │
└───────────────────────────────────────────────┘

Relations :
  LegalDeadline "0..*" ──── "0..1" LegalRecord   [record / LegalRecord.deadlines] (porte la FK recordId)
  LegalDeadline "0..*" ──── "1" User   [createdBy / User.createdLegalDeadlines] (porte la FK createdById, relation "LegalDeadlineCreator")

Contraintes :
  @@index([status, dueDate])
```

---

## Énumérations (toutes les valeurs)

```
«enum» UserStatus
  ACTIVE, INACTIVE

«enum» EmployeeStatus
  ACTIVE, INACTIVE

«enum» LeaveRequestStatus
  PENDING, APPROVED, REJECTED, CANCELLED

«enum» EmploymentContractStatus
  DRAFT, ACTIVE, COMPLETED, TERMINATED

«enum» EmployeeHistoryType
  PROFILE_CREATED, PROFILE_UPDATED, POSITION_CHANGED, STATUS_CHANGED, CONTRACT_CREATED, CONTRACT_UPDATED, CONTRACT_DELETED, DOCUMENT_UPLOADED, DOCUMENT_DELETED

«enum» NotificationType
  LEAVE_REQUEST_SUBMITTED, LEAVE_REQUEST_DECIDED, LEAVE_REQUEST_CANCELLED, LEGAL_DEADLINE_DUE

«enum» PayrollPeriodStatus
  OPEN, CALCULATED, VALIDATED

«enum» PayrollItemType
  EARNING, DEDUCTION

«enum» AccountCategory
  ASSET, LIABILITY, EQUITY, REVENUE, EXPENSE

«enum» JournalEntryStatus
  DRAFT, POSTED

«enum» FinancialMovementType
  EXPENSE, REVENUE

«enum» LegalRecordType
  CONTRACT, DOSSIER

«enum» LegalRecordStatus
  ACTIVE, CLOSED, ARCHIVED

«enum» LegalDeadlineStatus
  OPEN, COMPLETED, CANCELLED
```

---

## Points forts du modèle RH

- **Employee séparé de User** : un employé peut exister sans compte de connexion.
- **RBAC par permissions** (`Role` → `Permission`, guard `@RequirePermissions`) au lieu de rôles codés en dur.
- **Argent en entiers (millimes)** : pas d'erreurs d'arrondi.
- **Soldes de congés par type et par année** (`LeaveBalance`).
- **Historique / audit** du dossier employé (`EmployeeHistory`).
- **Comptabilité en partie double** (`JournalEntry` / `JournalLine`).
- Contraintes d'unicité et index explicites, dates en `DateTime`.

## Lacunes à combler (par rapport à kusa-erp)

- Pas de **workflow d'approbation multi-niveaux** (un seul `reviewer` sur `LeaveRequest`).
- Pas de **manager** sur `Department` / `Team`.
- Pas de **jours fériés**, **horaires de travail**, **pointage / présence**.
- Pas de **demandes d'attestation** (seulement des modèles `CertificateTemplate`, sans relation).
- Pas de **formation**, **recrutement**, **stages**, **compétences**, **évaluations de performance**.
- Pas de module **projets / Kanban / tickets**.
- `EmploymentContract.contractType` est une chaîne libre (pas de référentiel).
- Pas de lien **paie → comptabilité**.
- `Employee` sans date de naissance, CIN, genre (nécessaires pour congés maternité, attestations, CNSS).
