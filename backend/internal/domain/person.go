package domain

// LongestLife: старше этого возраста человек без даты смерти считается умершим.
const LongestLife = 110

type Life struct {
	Living  string // yes, no, unknown
	Born    int    // 0, если неизвестен
	Died    int
	Consent bool
}

// Protected сообщает, что год рождения и родственников показывать нельзя.
// «Неизвестно» приравнено к «жив»: ошибка в эту сторону никому не вредит.
func (l Life) Protected(thisYear int) bool {
	if l.Consent || l.Living == "no" || l.Died != 0 {
		return false
	}
	return l.Living == "yes" || l.Born == 0 || thisYear-l.Born < LongestLife
}
