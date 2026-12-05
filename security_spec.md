# Security Specification — إعدادية المنتظر للبنين

## 1. Data Invariants
1. Public readers may read `settings` and `announcements` where `status == 'published'` (client feed further filters `audienceMode == 'all'` for unauthenticated visitors). Draft/archived announcements are readable only by verified admins or the authoring teacher.
2. `admins` documents contain PII (`email`) and RBAC roles (`owner` / `supervisor`). Non-admins cannot read or list other admin records; only the bootstrapped primary owner (`ronsm799@gmail.com` with `email_verified == true`) or an existing `owner` can write `/admins/{uid}`.
3. `adminNotes` are strictly owner-isolated (`resource.data.ownerUid == request.auth.uid`) on `get`, `list`, `create`, `update`, and `delete`.
4. All document IDs must match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), and all strings and arrays enforce explicit `.size()` bounds.
5. Unified `announcements` ("الصفحة الرئيسية") enforces tiered publishing:
   - Only verified admins (`owner`/`supervisor`) may publish announcements with `audienceMode == 'all'`, manage any announcement, or delete/modify other staff members' posts.
   - Verified teachers (`role == 'teacher'` linked via `users/staff_<authorUsername>.linkedGoogleUid`) may create posts ONLY with `authorRole == 'teacher'` and scoped targeting (`audienceMode != 'all'` and `'all'` absent from `audienceTargetKeys`), and may update/delete only their own posts without escalating `audienceMode` to `'all'`.
   - Posts require non-empty `body` OR at least one attachment OR a `voiceNote`, and strictly allowlisted Arabic/normalized categories.
6. Standalone `private_inquiries` & `private_inquiry_messages` ("الاستفسارات"):
   - Completely isolated per thread: readable and replyable ONLY by the owning student (`users/student_<studentNationalId>.linkedGoogleUid == request.auth.uid`), school administration (`isAdmin()`) when `recipientType == 'administration'`, or the specific target teacher (`users/staff_<teacherUsername>.linkedGoogleUid == request.auth.uid`) when `recipientType == 'teacher'`.
   - New inquiries may only be created by the owning student (`status == 'new'`), and `private_inquiry_messages` strictly enforces Master Gate parent existence (`exists(/databases/$(database)/documents/private_inquiries/$(inquiryId))`) and parent participant authorization.
   - Students cannot read other students' inquiries, teachers cannot read inquiries addressed to administration or other teachers, and students cannot alter management-only status fields beyond resetting `answered -> in_progress` upon reply.
7. `notifications`, `support_inquiries`, and `fcm_tokens` enforce `isValidId`, bounded fields, and verified user / admin ownership checks.
8. `weekly_schedules` and `exam_schedules` expose only `isPublished == true` entries to verified portal users (teachers/students), restrict draft reads and all writes/deletes to verified admins, and log every change into immutable `schedule_revisions`.

## 2. Dirty Dozen Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. Unauthenticated create on `/announcements/a1` -> Denied.
2. Unauthenticated read on `/announcements/draft1` where `status == 'draft'` -> Denied.
3. Teacher attempting to create `/announcements/a1` with `audienceMode == 'all'` -> Denied.
4. Teacher attempting to update or delete another staff member's `/announcements/a2` -> Denied.
5. Admin or teacher writing `/announcements/a1` with ghost field `isVerified: true` -> Denied (`hasOnly`).
6. Admin writing `/announcements/a1` with oversized `title` (`> 200` chars) or `attachments` (`> 20` items) -> Denied.
7. Admin writing `/announcements/bad!id$` with invalid path ID characters -> Denied (`isValidId`).
8. Unauthenticated read/list on `/private_inquiries/inq1` -> Denied.
9. Student attempting to create `/private_inquiries/inq1` for another student's `studentNationalId` -> Denied.
10. Teacher attempting to read `/private_inquiries/inq1` with `recipientType == 'administration'` or assigned to another teacher -> Denied.
11. Student attempting to create `/private_inquiry_messages/m1` referencing a non-existent parent `inquiryId` or another student's thread -> Denied (Master Gate).
12. Authenticated non-admin attempting self-promotion by writing `/admins/{uid}` with `role: 'owner'` or non-owner reading `/adminNotes/n1` -> Denied.
