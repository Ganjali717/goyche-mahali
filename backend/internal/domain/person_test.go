package domain

import "testing"

func TestLivingPeopleAreProtected(t *testing.T) {
	for name, c := range map[string]struct {
		l    Life
		want bool
	}{
		"жив":                        {Life{Living: "yes", Born: 1950}, true},
		"жив, согласие есть":         {Life{Living: "yes", Born: 1950, Consent: true}, false},
		"неизвестно, дат нет":        {Life{Living: "unknown"}, true},
		"неизвестно, родился в 1970": {Life{Living: "unknown", Born: 1970}, true},
		"неизвестно, родился в 1800": {Life{Living: "unknown", Born: 1800}, false},
		"умер":            {Life{Living: "no", Born: 1950}, false},
		"есть год смерти": {Life{Living: "unknown", Born: 1990, Died: 2020}, false},
	} {
		if got := c.l.Protected(2026); got != c.want {
			t.Errorf("%s: %v, ждали %v", name, got, c.want)
		}
	}
}
