package domain

import "slices"

type Role string

const (
	Owner      Role = "owner"
	Admin      Role = "admin"
	Editor     Role = "editor"
	Author     Role = "author"
	Moderator  Role = "moderator"
	Translator Role = "translator"
)

var Roles = []Role{Owner, Admin, Editor, Author, Moderator, Translator}

func (r Role) Valid() bool { return slices.Contains(Roles, r) }

type Perm string

const (
	PermSelf             Perm = "self"              // любой вошедший: профиль, свои сессии
	PermContentRead      Perm = "content.read"      // смотреть материалы в CMS
	PermContentWrite     Perm = "content.write"     // создавать и править черновики
	PermContentPublish   Perm = "content.publish"   // публиковать, архивировать, править опубликованное, возвращать версии
	PermMediaWrite       Perm = "media.write"       // загружать файлы
	PermSubmissions      Perm = "submissions"       // народный архив
	PermTranslate        Perm = "translate"         // писать переводы
	PermTranslatePublish Perm = "translate.publish" // принимать переводы
	PermPages            Perm = "pages"             // страницы и тексты интерфейса
	PermSite             Perm = "site"              // меню, тема, редиректы
	PermExport           Perm = "export"
	PermUsers            Perm = "users"
	PermAudit            Perm = "audit"
	PermOwnership        Perm = "ownership" // передать владение
)

var editorPerms = []Perm{
	PermSelf, PermContentRead, PermContentWrite, PermContentPublish, PermMediaWrite, PermSubmissions,
	PermTranslate, PermTranslatePublish, PermPages, PermExport,
}

var adminPerms = append(slices.Clone(editorPerms), PermSite, PermUsers, PermAudit)

var grants = map[Role][]Perm{
	Owner:      append(slices.Clone(adminPerms), PermOwnership),
	Admin:      adminPerms,
	Editor:     editorPerms,
	Author:     {PermSelf, PermContentRead, PermContentWrite, PermMediaWrite},
	Moderator:  {PermSelf, PermContentRead, PermSubmissions},
	Translator: {PermSelf, PermContentRead, PermTranslate},
}

func (r Role) Can(p Perm) bool { return slices.Contains(grants[r], p) }

func (r Role) Perms() []Perm { return grants[r] }

type Status string

const (
	StatusDraft     Status = "draft"
	StatusReview    Status = "review"
	StatusPublished Status = "published"
	StatusArchived  Status = "archived"
)

func (s Status) Valid() bool {
	return s == StatusDraft || s == StatusReview || s == StatusPublished || s == StatusArchived
}

type Fact string

const (
	FactVerified   Fact = "verified"
	FactYoxlanilir Fact = "yoxlanilir"
	FactDisputed   Fact = "disputed"
)

func (f Fact) Valid() bool { return f == FactVerified || f == FactYoxlanilir || f == FactDisputed }

// SettleFact: без источника факт не может считаться проверенным,
// а спор возможен, только когда источников хотя бы два.
func SettleFact(want Fact, sources int) Fact {
	if !want.Valid() || sources == 0 {
		return FactYoxlanilir
	}
	if want == FactDisputed && sources < 2 {
		return FactYoxlanilir
	}
	return want
}

// CheckTransition решает, может ли роль перевести материал из одного статуса в другой.
// own: материал создал сам пользователь.
func CheckTransition(r Role, own bool, from, to Status) bool {
	if !to.Valid() || from == to {
		return false
	}
	if r.Can(PermContentPublish) {
		return true
	}
	return r.Can(PermContentWrite) && own &&
		((from == StatusDraft && to == StatusReview) || (from == StatusReview && to == StatusDraft))
}

// CanEdit: автор правит только своё и только до публикации.
func CanEdit(r Role, own bool, s Status) bool {
	if r.Can(PermContentPublish) {
		return true
	}
	return r.Can(PermContentWrite) && own && (s == StatusDraft || s == StatusReview)
}

// Actor: кто выполняет действие. Нулевой ID у системы (импорт).
type Actor struct {
	ID   int64
	Name string
	Role Role
}

func System(name string) Actor { return Actor{Name: name, Role: Owner} }
