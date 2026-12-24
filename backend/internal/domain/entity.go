package domain

import "slices"

// L: подпись на трёх языках интерфейса.
type L struct {
	Az string `json:"az"`
	Ru string `json:"ru"`
	En string `json:"en"`
}

type Kind string

const (
	Text  Kind = "text"
	Area  Kind = "area" // несколько строк без оформления
	Rich  Kind = "rich" // очищенный HTML
	Slugs Kind = "slug"
	Int   Kind = "int"
	Float Kind = "float"
	Bool  Kind = "bool"
	Date  Kind = "date"
	Enum  Kind = "enum"
	Ref   Kind = "ref"
	Tags  Kind = "tags"
)

type Option struct {
	Value string `json:"value"`
	Label L      `json:"label"`
}

type Field struct {
	Name      string   `json:"name"`
	Kind      Kind     `json:"kind"`
	Label     L        `json:"label"`
	Help      *L       `json:"help,omitempty"`
	Required  bool     `json:"required,omitempty"`
	Translate bool     `json:"translate,omitempty"`
	Ref       string   `json:"ref,omitempty"`
	Options   []Option `json:"options,omitempty"`
	Min       *float64 `json:"min,omitempty"`
	Max       *float64 `json:"max,omitempty"`
	MaxLen    int      `json:"maxLen,omitempty"`
	List      bool     `json:"list,omitempty"`     // колонка списка
	Filter    bool     `json:"filter,omitempty"`   // фильтр списка
	ReadOnly  bool     `json:"readOnly,omitempty"` // заполняет сервер
}

type Entity struct {
	Name   string  `json:"name"`
	Label  L       `json:"label"` // множественное число
	One    L       `json:"one"`   // единственное
	Group  string  `json:"group"` // раздел меню CMS
	Title  string  `json:"-"`     // SQL-выражение заголовка, таблица под именем t
	Search string  `json:"-"`     // SQL-выражение для поиска
	Sort   string  `json:"-"`     // порядок по умолчанию
	Fields []Field `json:"fields"`
	Fact   bool    `json:"fact"`           // есть статус факта и источники
	Slug   string  `json:"-"`              // поле, из которого строится адрес
	Path   string  `json:"path,omitempty"` // адрес на сайте: /kend/{slug}
	Write  Perm    `json:"write"`          // право менять, если не content.write
}

func (e Entity) Field(name string) (Field, bool) {
	i := slices.IndexFunc(e.Fields, func(f Field) bool { return f.Name == name })
	if i < 0 {
		return Field{}, false
	}
	return e.Fields[i], true
}

func (e Entity) Translatable() []Field {
	var out []Field
	for _, f := range e.Fields {
		if f.Translate {
			out = append(out, f)
		}
	}
	return out
}

func FindEntity(name string) (Entity, bool) {
	i := slices.IndexFunc(Entities, func(e Entity) bool { return e.Name == name })
	if i < 0 {
		return Entity{}, false
	}
	return Entities[i], true
}

func num(v float64) *float64 { return &v }

var (
	lName    = L{"Adı", "Название", "Name"}
	lSlug    = L{"Səhifənin ünvanı", "Адрес страницы", "Page address"}
	lVillage = L{"Kənd", "Село", "Village"}
	lDesc    = L{"Mətn", "Текст", "Text"}
	lNote    = L{"Qeyd", "Примечание", "Note"}
	lYear    = L{"İl", "Год", "Year"}
	lTitle   = L{"Başlıq", "Заголовок", "Title"}

	slugField = Field{Name: "slug", Kind: Slugs, Label: lSlug, MaxLen: 120,
		Help: &L{"Boş qoysanız, addan özü yaranacaq", "Оставьте пустым: адрес получится из названия", "Leave empty to build it from the name"}}
	village = Field{Name: "village_id", Kind: Ref, Ref: "village", Label: lVillage, List: true, Filter: true}
)

func year(name string, l L) Field {
	return Field{Name: name, Kind: Int, Label: l, Min: num(1000), Max: num(2100)}
}

// Entities: материалы CMS. По этому списку работают формы, списки, проверка, версии, переводы и экспорт.
var Entities = []Entity{
	{
		Name: "rayon", Group: "yer", Label: L{"Rayonlar", "Районы", "Districts"}, One: L{"Rayon", "Район", "District"},
		Title: "t.name_az", Search: "t.name_az || ' ' || t.center_now", Sort: "sort", Slug: "name_az", Path: "/rayon/{slug}", Fact: true,
		Fields: []Field{
			{Name: "name_az", Kind: Text, Label: lName, Required: true, Translate: true, MaxLen: 120},
			slugField,
			{Name: "center_now", Kind: Text, Label: L{"İndiki mərkəzi", "Нынешний центр", "Present-day centre"}, List: true, MaxLen: 120},
			{Name: "description", Kind: Rich, Label: lDesc, Translate: true},
			{Name: "sort", Kind: Int, Label: L{"Sıra", "Порядок", "Order"}, Min: num(0), Max: num(1000)},
		},
	},
	{
		Name: "village", Group: "yer", Label: L{"Kəndlər", "Сёла", "Villages"}, One: L{"Kənd", "Село", "Village"},
		Title: "t.name_az", Search: "t.name_az || ' ' || t.name_current || ' ' || array_to_string(t.aliases, ' ')",
		Sort: "name_az", Slug: "name_az", Path: "/kend/{slug}", Fact: true,
		Fields: []Field{
			{Name: "name_az", Kind: Text, Label: L{"Tarixi adı", "Историческое название", "Historical name"}, Required: true, Translate: true, MaxLen: 120},
			slugField,
			{Name: "rayon_id", Kind: Ref, Ref: "rayon", Label: L{"Rayon", "Район", "District"}, Required: true, List: true, Filter: true},
			{Name: "name_current", Kind: Text, Label: L{"İndiki rəsmi adı", "Нынешнее официальное название", "Present official name"}, List: true, MaxLen: 120},
			{Name: "aliases", Kind: Tags, Label: L{"Mənbələrdə başqa yazılışları", "Другие написания в источниках", "Other spellings in sources"}},
			{Name: "lon", Kind: Float, Label: L{"Uzunluq dairəsi", "Долгота", "Longitude"}, Required: true, Min: num(44), Max: num(47)},
			{Name: "lat", Kind: Float, Label: L{"En dairəsi", "Широта", "Latitude"}, Required: true, Min: num(39), Max: num(42)},
			{Name: "elevation_m", Kind: Int, Label: L{"Yüksəklik, m", "Высота, м", "Elevation, m"}, Min: num(0), Max: num(5000)},
			{Name: "lake_distance_km", Kind: Float, Label: L{"Gölə qədər, km", "До озера, км", "Distance to the lake, km"}, Min: num(0), Max: num(200)},
			{Name: "description", Kind: Rich, Label: L{"Kəndin tarixi", "История села", "History of the village"}, Translate: true},
			{Name: "resettled", Kind: Rich, Label: L{"Hara köçdülər", "Куда переселились", "Where people moved"}, Translate: true},
			{Name: "wikipedia_az", Kind: Text, Label: L{"Vikipediyada məqalə", "Статья в Википедии", "Wikipedia article"}, MaxLen: 200},
			{Name: "scene", Kind: Text, Label: L{"3D görüntü", "3D-сцена", "3D scene"}, MaxLen: 40, ReadOnly: true},
		},
	},
	{
		Name: "village_name", Group: "yer", Label: L{"Kənd adları", "Названия сёл", "Village names"}, One: L{"Kənd adı", "Название села", "Village name"},
		Title: "t.name", Search: "t.name", Sort: "name", Fact: true,
		Fields: []Field{
			func() Field { f := village; f.Required = true; return f }(),
			{Name: "name", Kind: Text, Label: lName, Required: true, MaxLen: 120},
			{Name: "era", Kind: Enum, Label: L{"Dövr", "Эпоха", "Period"}, Required: true, List: true, Filter: true, Options: []Option{
				{"historical", L{"Tarixi", "Историческое", "Historical"}}, {"soviet", L{"Sovet dövrü", "Советское", "Soviet"}}, {"current", L{"İndiki", "Нынешнее", "Present"}}}},
			year("year_from", L{"Hansı ildən", "С года", "From year"}), year("year_to", L{"Hansı ilə qədər", "По год", "To year"}),
			{Name: "note", Kind: Area, Label: lNote},
		},
	},
	{
		Name: "place", Group: "yer", Label: L{"Yerlər", "Места", "Places"}, One: L{"Yer", "Место", "Place"},
		Title: "t.name_az", Search: "t.name_az", Sort: "name_az", Slug: "name_az", Path: "/yer/{slug}", Fact: true,
		Fields: []Field{
			{Name: "name_az", Kind: Text, Label: lName, Required: true, Translate: true, MaxLen: 200},
			slugField,
			{Name: "kind", Kind: Enum, Label: L{"Növü", "Вид", "Kind"}, Required: true, List: true, Filter: true, Options: []Option{
				{"spring", L{"Bulaq", "Родник", "Spring"}}, {"mosque", L{"Məscid", "Мечеть", "Mosque"}}, {"cemetery", L{"Qəbiristanlıq", "Кладбище", "Cemetery"}},
				{"monument", L{"Abidə", "Памятник", "Monument"}}, {"other", L{"Başqa", "Другое", "Other"}}}},
			village,
			{Name: "lon", Kind: Float, Label: L{"Uzunluq dairəsi", "Долгота", "Longitude"}, Min: num(44), Max: num(47)},
			{Name: "lat", Kind: Float, Label: L{"En dairəsi", "Широта", "Latitude"}, Min: num(39), Max: num(42)},
			{Name: "description", Kind: Rich, Label: lDesc, Translate: true},
		},
	},
	{
		Name: "person", Group: "insan", Label: L{"İnsanlar", "Люди", "People"}, One: L{"İnsan", "Человек", "Person"},
		Title: "t.name_az", Search: "t.name_az || ' ' || t.occupation", Sort: "name_az", Slug: "name_az", Path: "/insan/{slug}", Fact: true,
		Fields: []Field{
			{Name: "name_az", Kind: Text, Label: L{"Adı və soyadı", "Имя и фамилия", "Full name"}, Required: true, Translate: true, MaxLen: 200},
			slugField,
			{Name: "gender", Kind: Enum, Label: L{"Cinsi", "Пол", "Sex"}, Options: []Option{
				{"", L{"Göstərilməyib", "Не указан", "Not given"}}, {"m", L{"Kişi", "Мужской", "Male"}}, {"f", L{"Qadın", "Женский", "Female"}}}},
			func() Field {
				f := year("born_year", L{"Doğum ili", "Год рождения", "Year of birth"})
				f.List = true
				return f
			}(),
			func() Field {
				f := year("died_year", L{"Vəfat ili", "Год смерти", "Year of death"})
				f.List = true
				return f
			}(),
			{Name: "living", Kind: Enum, Required: true, Filter: true, Label: L{"Sağdırmı", "Жив ли человек", "Is the person living"}, Options: []Option{
				{"unknown", L{"Bilinmir", "Неизвестно", "Unknown"}}, {"yes", L{"Sağdır", "Жив", "Living"}}, {"no", L{"Vəfat edib", "Умер", "Deceased"}}},
				Help: &L{"Sağ insanın doğum ili və qohumları razılıq olmadan saytda görünmür", "Год рождения и родственники живого человека без согласия на сайте не видны", "A living person's birth year and relatives stay hidden without consent"}},
			{Name: "consent_by", Kind: Text, Label: L{"Razılığı kim verib", "Кто дал согласие", "Consent given by"}, MaxLen: 200},
			{Name: "consent_on", Kind: Date, Label: L{"Razılıq tarixi", "Дата согласия", "Date of consent"}},
			{Name: "occupation", Kind: Text, Label: L{"Sahəsi", "Занятие", "Occupation"}, List: true, Translate: true, MaxLen: 120},
			village,
			{Name: "family_id", Kind: Ref, Ref: "family", Label: L{"Nəsil", "Род", "Family"}, Filter: true},
			{Name: "portrait_id", Kind: Ref, Ref: "media", Label: L{"Portret", "Портрет", "Portrait"}},
			{Name: "biography", Kind: Rich, Label: L{"Tərcümeyi-hal", "Биография", "Biography"}, Translate: true},
		},
	},
	{
		Name: "family", Group: "insan", Label: L{"Nəsillər", "Роды", "Families"}, One: L{"Nəsil", "Род", "Family"},
		Title: "t.name_az", Search: "t.name_az", Sort: "name_az", Slug: "name_az", Path: "/nesil/{slug}", Fact: true,
		Fields: []Field{
			{Name: "name_az", Kind: Text, Label: lName, Required: true, Translate: true, MaxLen: 200},
			slugField, village,
			{Name: "root_person_id", Kind: Ref, Ref: "person", Label: L{"Nəslin başı", "Родоначальник", "Founder"}, List: true},
			{Name: "description", Kind: Rich, Label: lDesc, Translate: true},
		},
	},
	{
		Name: "kinship", Group: "insan", Label: L{"Qohumluq", "Родство", "Kinship"}, One: L{"Qohumluq əlaqəsi", "Связь родства", "Kinship link"},
		Title:  "(SELECT name_az FROM person p WHERE p.id = t.person_a) || ' → ' || (SELECT name_az FROM person p WHERE p.id = t.person_b)",
		Search: "(SELECT string_agg(name_az, ' ') FROM person p WHERE p.id IN (t.person_a, t.person_b))", Sort: "id", Fact: true,
		Fields: []Field{
			{Name: "kind", Kind: Enum, Label: L{"Əlaqə", "Связь", "Link"}, Required: true, List: true, Filter: true, Options: []Option{
				{"parent", L{"Valideyn → övlad", "Родитель → ребёнок", "Parent → child"}}, {"spouse", L{"Ər-arvad", "Супруги", "Spouses"}}}},
			{Name: "person_a", Kind: Ref, Ref: "person", Label: L{"Valideyn və ya həyat yoldaşı", "Родитель или супруг", "Parent or spouse"}, Required: true, List: true},
			{Name: "person_b", Kind: Ref, Ref: "person", Label: L{"Övlad və ya həyat yoldaşı", "Ребёнок или супруг", "Child or spouse"}, Required: true, List: true},
			{Name: "note", Kind: Area, Label: lNote},
		},
	},
	{
		Name: "event", Group: "tarix", Label: L{"Hadisələr", "События", "Events"}, One: L{"Hadisə", "Событие", "Event"},
		Title: "t.title_az", Search: "t.title_az || ' ' || t.date_label", Sort: "year_from", Fact: true,
		Fields: []Field{
			{Name: "title_az", Kind: Text, Label: lTitle, Required: true, Translate: true, MaxLen: 200},
			{Name: "date_label", Kind: Text, Label: L{"Tarix, saytda göründüyü kimi", "Дата, как на сайте", "Date as shown on the site"}, Required: true, List: true, MaxLen: 60},
			func() Field {
				f := year("year_from", L{"Başlanğıc ili", "Год начала", "First year"})
				f.Required = true
				f.List = true
				return f
			}(),
			year("year_to", L{"Son il", "Последний год", "Last year"}),
			{Name: "body", Kind: Rich, Label: lDesc, Translate: true},
			{Name: "featured", Kind: Bool, Label: L{"Ana səhifədə göstər", "Показывать на главной", "Show on the home page"}, List: true},
			village,
		},
	},
	{
		Name: "document", Group: "tarix", Label: L{"Sənədlər", "Документы", "Documents"}, One: L{"Sənəd", "Документ", "Document"},
		Title: "t.title_az", Search: "t.title_az", Sort: "year", Slug: "title_az", Path: "/sened/{slug}", Fact: true,
		Fields: []Field{
			{Name: "title_az", Kind: Text, Label: lTitle, Required: true, Translate: true, MaxLen: 200},
			slugField,
			{Name: "date_label", Kind: Text, Label: L{"Tarix, saytda göründüyü kimi", "Дата, как на сайте", "Date as shown on the site"}, MaxLen: 60},
			func() Field { f := year("year", lYear); f.List = true; return f }(),
			{Name: "media_id", Kind: Ref, Ref: "media", Label: L{"Fayl", "Файл", "File"}},
			village,
			{Name: "body", Kind: Rich, Label: lDesc, Translate: true},
		},
	},
	{
		Name: "migration", Group: "tarix", Label: L{"Köçlər", "Переселения", "Resettlements"}, One: L{"Köç", "Переселение", "Resettlement"},
		Title: "(SELECT name_az FROM village v WHERE v.id = t.village_id) || ' → ' || t.destination", Search: "t.destination", Sort: "year", Fact: true,
		Fields: []Field{
			func() Field {
				f := village
				f.Required = true
				f.Label = L{"Haradan", "Откуда", "From"}
				return f
			}(),
			{Name: "destination", Kind: Text, Label: L{"Hara", "Куда", "To"}, Required: true, Translate: true, MaxLen: 200},
			func() Field { f := year("year", lYear); f.List = true; f.Min = num(1500); return f }(),
			{Name: "households", Kind: Int, Label: L{"Ailə sayı", "Число семей", "Households"}, Min: num(0), Max: num(100000), List: true},
			{Name: "note", Kind: Area, Label: lNote, Translate: true},
		},
	},
	{
		Name: "article", Group: "medeniyyet", Label: L{"Məqalə və xatirələr", "Статьи и воспоминания", "Articles and memories"}, One: L{"Məqalə", "Статья", "Article"},
		Title: "t.title_az", Search: "t.title_az || ' ' || t.author_name", Sort: "title_az", Slug: "title_az", Path: "/yazi/{slug}", Fact: true,
		Fields: []Field{
			{Name: "title_az", Kind: Text, Label: lTitle, Required: true, Translate: true, MaxLen: 200},
			slugField,
			{Name: "section", Kind: Enum, Label: L{"Bölmə", "Раздел", "Section"}, Required: true, List: true, Filter: true, Options: []Option{
				{"customs", L{"Adətlər və toy", "Обычаи и свадьба", "Customs and weddings"}}, {"cuisine", L{"Mətbəx", "Кухня", "Cuisine"}},
				{"craft", L{"Sənətkarlıq", "Ремёсла", "Crafts"}}, {"folklore", L{"Folklor", "Фольклор", "Folklore"}},
				{"history", L{"Tarix", "История", "History"}}, {"memory", L{"Xatirə", "Воспоминание", "Memory"}}}},
			{Name: "author_name", Kind: Text, Label: L{"Kim danışıb və ya yazıb", "Кто рассказал или написал", "Told or written by"}, List: true, MaxLen: 200},
			{Name: "summary", Kind: Area, Label: L{"Qısa mətn", "Коротко", "Summary"}, Translate: true, MaxLen: 600},
			{Name: "body", Kind: Rich, Label: lDesc, Translate: true},
			{Name: "is_legend", Kind: Bool, Label: L{"Rəvayətdir", "Это легенда", "This is a legend"},
				Help: &L{"Saytda faktlardan ayrıca nişanlanır", "На сайте помечается отдельно от фактов", "Marked on the site as not a fact"}},
			{Name: "is_verbatim", Kind: Bool, Label: L{"Şeir, mahnı və ya xatirə", "Стихи, песня или воспоминание", "Poem, song or memory"},
				Help: &L{"Maşın tərcüməsi qadağandır", "Машинный перевод запрещён", "Machine translation is not allowed"}},
			village,
			{Name: "person_id", Kind: Ref, Ref: "person", Label: L{"Kim haqqında", "О ком", "About"}},
			{Name: "cover_id", Kind: Ref, Ref: "media", Label: L{"Şəkil", "Изображение", "Picture"}},
		},
	},
	{
		Name: "dialect_word", Group: "medeniyyet", Label: L{"Şivə lüğəti", "Словарь говора", "Dialect dictionary"}, One: L{"Söz", "Слово", "Word"},
		Title: "t.word", Search: "t.word || ' ' || t.meaning", Sort: "word", Fact: true,
		Fields: []Field{
			{Name: "word", Kind: Text, Label: L{"Söz", "Слово", "Word"}, Required: true, MaxLen: 120},
			{Name: "meaning", Kind: Area, Label: L{"Mənası", "Значение", "Meaning"}, Required: true, Translate: true, List: true, MaxLen: 1000},
			{Name: "example", Kind: Area, Label: L{"Misal", "Пример", "Example"}, MaxLen: 1000},
			village,
			{Name: "audio_id", Kind: Ref, Ref: "media", Label: L{"Səs yazısı", "Запись голоса", "Recording"}},
		},
	},
	{
		Name: "media", Group: "media", Write: PermMediaWrite, Label: L{"Mediateka", "Медиатека", "Media library"}, One: L{"Material", "Материал", "Item"},
		Title: "t.title_az", Search: "t.title_az || ' ' || t.owner_name || ' ' || t.file_name", Sort: "-created_at", Fact: true,
		Fields: []Field{
			{Name: "title_az", Kind: Text, Label: lTitle, Required: true, Translate: true, MaxLen: 200},
			{Name: "kind", Kind: Enum, Label: L{"Növü", "Вид", "Kind"}, Required: true, List: true, Filter: true, Options: []Option{
				{"photo", L{"Şəkil", "Фото", "Photo"}}, {"audio", L{"Səs", "Аудио", "Audio"}}, {"video", L{"Video (YouTube)", "Видео (YouTube)", "Video (YouTube)"}}, {"document", L{"Sənəd", "Документ", "Document"}}}},
			{Name: "rights", Kind: Enum, Label: L{"Hüquqlar", "Права", "Rights"}, Required: true, List: true, Filter: true, Options: []Option{
				{"unknown", L{"Məlum deyil", "Неизвестны", "Unknown"}}, {"open", L{"Dərc etmək olar", "Можно публиковать", "May be published"}}, {"closed", L{"Dərc etmək olmaz", "Публиковать нельзя", "May not be published"}}},
				Help: &L{"Yalnız «Dərc etmək olar» seçilən fayl saytda açılır", "На сайте открывается только файл с отметкой «Можно публиковать»", "Only files marked “May be published” open on the site"}},
			{Name: "owner_name", Kind: Text, Label: L{"Sahibi", "Владелец", "Owner"}, List: true, MaxLen: 200},
			{Name: "license", Kind: Text, Label: L{"Lisenziya və ya şərt", "Лицензия или условие", "Licence or terms"}, MaxLen: 200},
			{Name: "youtube_id", Kind: Text, Label: L{"YouTube ünvanı", "Адрес на YouTube", "YouTube address"}, MaxLen: 200},
			year("year", lYear),
			{Name: "date_label", Kind: Text, Label: L{"Tarix, saytda göründüyü kimi", "Дата, как на сайте", "Date as shown on the site"}, MaxLen: 60},
			{Name: "then_now", Kind: Enum, Label: L{"«O vaxt və indi»", "«Тогда и сейчас»", "“Then and now”"}, Options: []Option{
				{"", L{"Yox", "Нет", "No"}}, {"then", L{"O vaxt", "Тогда", "Then"}}, {"now", L{"İndi", "Сейчас", "Now"}}}},
			village,
			{Name: "person_id", Kind: Ref, Ref: "person", Label: L{"İnsan", "Человек", "Person"}},
			{Name: "description", Kind: Area, Label: lDesc, Translate: true, MaxLen: 4000},
		},
	},
	{
		Name: "source", Group: "menbe", Label: L{"Mənbələr", "Источники", "Sources"}, One: L{"Mənbə", "Источник", "Source"},
		Title: "t.title", Search: "t.title || ' ' || t.author || ' ' || t.archive_ref", Sort: "title",
		Fields: []Field{
			{Name: "title", Kind: Text, Label: lTitle, Required: true, MaxLen: 400},
			{Name: "kind", Kind: Enum, Label: L{"Növü", "Вид", "Kind"}, Required: true, List: true, Filter: true, Options: []Option{
				{"book", L{"Kitab", "Книга", "Book"}}, {"archive", L{"Arxiv", "Архив", "Archive"}}, {"article", L{"Məqalə", "Статья", "Article"}},
				{"interview", L{"Müsahibə", "Интервью", "Interview"}}, {"site", L{"Sayt", "Сайт", "Website"}}}},
			{Name: "author", Kind: Text, Label: L{"Müəllif", "Автор", "Author"}, List: true, MaxLen: 200},
			func() Field { f := year("year", lYear); f.List = true; return f }(),
			{Name: "publisher", Kind: Text, Label: L{"Nəşriyyat və ya jurnal", "Издательство или журнал", "Publisher or journal"}, MaxLen: 200},
			{Name: "url", Kind: Text, Label: L{"İnternet ünvanı", "Адрес в интернете", "Web address"}, MaxLen: 500},
			{Name: "archive_ref", Kind: Text, Label: L{"Fond, siyahı, iş", "Фонд, опись, дело", "Archive reference"}, MaxLen: 200},
			{Name: "license", Kind: Text, Label: L{"Lisenziya", "Лицензия", "Licence"}, MaxLen: 200},
			{Name: "note", Kind: Area, Label: lNote},
		},
	},
	{
		Name: "page", Group: "sayt", Write: PermPages, Label: L{"Səhifələr", "Страницы", "Pages"}, One: L{"Səhifə", "Страница", "Page"},
		Title: "t.title_az", Search: "t.title_az", Sort: "title_az", Slug: "title_az", Path: "/{slug}",
		Fields: []Field{
			{Name: "title_az", Kind: Text, Label: lTitle, Required: true, Translate: true, MaxLen: 200},
			slugField,
			{Name: "summary", Kind: Area, Label: L{"Axtarış sistemləri üçün qısa mətn", "Коротко, для поисковиков", "Summary for search engines"}, Translate: true, MaxLen: 300},
			{Name: "body", Kind: Rich, Label: lDesc, Translate: true},
		},
	},
}
