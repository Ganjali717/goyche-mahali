package domain

import "testing"

func TestOnlyOwnerTransfersOwnership(t *testing.T) {
	for _, r := range Roles {
		if got := r.Can(PermOwnership); got != (r == Owner) {
			t.Errorf("%s: передача владения = %v", r, got)
		}
	}
	if Role("hacker").Can(PermSelf) {
		t.Error("неизвестная роль получила право")
	}
}

func TestTransitions(t *testing.T) {
	for _, c := range []struct {
		r        Role
		own      bool
		from, to Status
		want     bool
	}{
		{Author, true, StatusDraft, StatusReview, true},
		{Author, false, StatusDraft, StatusReview, false},
		{Author, true, StatusReview, StatusPublished, false},
		{Author, true, StatusPublished, StatusDraft, false},
		{Editor, false, StatusReview, StatusPublished, true},
		{Editor, false, StatusPublished, StatusArchived, true},
		{Moderator, true, StatusDraft, StatusPublished, false},
		{Translator, true, StatusDraft, StatusReview, false},
		{Editor, true, StatusDraft, "deleted", false},
	} {
		if got := CheckTransition(c.r, c.own, c.from, c.to); got != c.want {
			t.Errorf("%s own=%v %s→%s = %v", c.r, c.own, c.from, c.to, got)
		}
	}
}

func TestSettleFact(t *testing.T) {
	for _, c := range []struct {
		want    Fact
		sources int
		got     Fact
	}{
		{FactVerified, 0, FactYoxlanilir}, {FactVerified, 1, FactVerified},
		{FactDisputed, 1, FactYoxlanilir}, {FactDisputed, 2, FactDisputed}, {"", 3, FactYoxlanilir},
	} {
		if got := SettleFact(c.want, c.sources); got != c.got {
			t.Errorf("SettleFact(%q, %d) = %q, ждали %q", c.want, c.sources, got, c.got)
		}
	}
}
