package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// FeishuCardSource identifies the origin system badge at the top/bottom of a Card V2.
type FeishuCardSource struct {
	Provider string `json:"provider"`
	Label    string `json:"label"`
	URL      string `json:"url,omitempty"`
}

// FeishuCardAction represents a clickable button or link action inside Card V2.
type FeishuCardAction struct {
	ID          string         `json:"id"`
	Text        string         `json:"text"`
	Style       string         `json:"style"` // primary | danger | default
	ActionKey   string         `json:"actionKey"`
	Payload     map[string]any `json:"payload,omitempty"`
	URL         string         `json:"url,omitempty"`
	ConfirmText string         `json:"confirmText,omitempty"`
}

// FeishuCardField represents a key-value cell inside a `fields` element.
type FeishuCardField struct {
	Label    string `json:"label"`
	Value    string `json:"value"`
	Tone     string `json:"tone,omitempty"` // default | blue | green | orange | red
	Copyable bool   `json:"copyable,omitempty"`
}

// FeishuCardMetric represents a KPI metric tile inside a `metrics` element.
type FeishuCardMetric struct {
	Label string `json:"label"`
	Value string `json:"value"`
	Delta string `json:"delta,omitempty"`
	Tone  string `json:"tone,omitempty"`
}

// FeishuCardStep represents a checklist or execution step inside a `steps` element.
type FeishuCardStep struct {
	Label  string `json:"label"`
	Status string `json:"status"` // pending | running | success | failed
	Detail string `json:"detail,omitempty"`
}

// FeishuCardContextItem represents metadata badges in a `context` row.
type FeishuCardContextItem struct {
	Label string `json:"label"`
	Value string `json:"value,omitempty"`
}

// FeishuCardElement describes one block inside a Feishu Card V2 payload.
type FeishuCardElement struct {
	Type        string                  `json:"type"`
	Content     string                  `json:"content,omitempty"`
	MaxLines    *int                    `json:"maxLines,omitempty"`
	Columns     *int                    `json:"columns,omitempty"`
	Fields      []FeishuCardField       `json:"fields,omitempty"`
	Metrics     []FeishuCardMetric      `json:"metrics,omitempty"`
	Steps       []FeishuCardStep        `json:"steps,omitempty"`
	Language    string                  `json:"language,omitempty"`
	Title       string                  `json:"title,omitempty"`
	DefaultOpen *bool                   `json:"defaultOpen,omitempty"`
	Actions     []FeishuCardAction      `json:"actions,omitempty"`
	Items       []FeishuCardContextItem `json:"items,omitempty"`
	Note        string                  `json:"note,omitempty"`
}

// FeishuCardHeader styles the top header banner of a Card V2.
type FeishuCardHeader struct {
	Title    string `json:"title"`
	Subtitle string `json:"subtitle,omitempty"`
	Theme    string `json:"theme"` // blue | green | orange | red | carmine | grey | purple
	Tag      string `json:"tag,omitempty"`
}

// FeishuCardStatus marks an interactive card as resolved after an action is clicked.
type FeishuCardStatus struct {
	IsResolved    bool   `json:"isResolved"`
	ResolvedBy    string `json:"resolvedBy,omitempty"`
	ResolvedTime  string `json:"resolvedTime,omitempty"`
	ResolvedText  string `json:"resolvedText,omitempty"`
	ResolvedTheme string `json:"resolvedTheme,omitempty"`
}

// FeishuCardDTO mirrors HXIM's native FeishuCard V2 structure.
type FeishuCardDTO struct {
	ID         string              `json:"id"`
	Version    string              `json:"version,omitempty"`
	Size       string              `json:"size,omitempty"` // compact | standard | wide
	Source     *FeishuCardSource   `json:"source,omitempty"`
	JiraKey    string              `json:"jiraKey,omitempty"`
	JiraURL    string              `json:"jiraUrl,omitempty"`
	RunID      string              `json:"runId,omitempty"`
	Header     FeishuCardHeader    `json:"header"`
	Elements   []FeishuCardElement `json:"elements"`
	CardStatus *FeishuCardStatus   `json:"cardStatus,omitempty"`
}

// CardTemplateElementSpec describes one declarative Card V2 element template supporting variable interpolation and dynamic array binding.
type CardTemplateElementSpec struct {
	Type        string                  `json:"type"`
	Content     string                  `json:"content,omitempty"`
	MaxLines    *int                    `json:"maxLines,omitempty"`
	Columns     *int                    `json:"columns,omitempty"`
	Fields      []FeishuCardField       `json:"fields,omitempty"`
	FieldsFrom  string                  `json:"fieldsFrom,omitempty"`
	Metrics     []FeishuCardMetric      `json:"metrics,omitempty"`
	MetricsFrom string                  `json:"metricsFrom,omitempty"`
	Steps       []FeishuCardStep        `json:"steps,omitempty"`
	StepsFrom   string                  `json:"stepsFrom,omitempty"`
	Language    string                  `json:"language,omitempty"`
	Title       string                  `json:"title,omitempty"`
	DefaultOpen *bool                   `json:"defaultOpen,omitempty"`
	Actions     []FeishuCardAction      `json:"actions,omitempty"`
	Items       []FeishuCardContextItem `json:"items,omitempty"`
	ItemsFrom   string                  `json:"itemsFrom,omitempty"`
	Note        string                  `json:"note,omitempty"`
}

// CardTemplateSpec defines a reusable, schema-driven Card V2 template with {{dot.path}} variable interpolation.
type CardTemplateSpec struct {
	Version  string                    `json:"version,omitempty"`
	Size     string                    `json:"size,omitempty"` // compact | standard | wide
	Source   *FeishuCardSource         `json:"source,omitempty"`
	JiraKey  string                    `json:"jiraKey,omitempty"`
	JiraURL  string                    `json:"jiraUrl,omitempty"`
	Header   FeishuCardHeader          `json:"header"`
	Elements []CardTemplateElementSpec `json:"elements"`
}

// CardTemplateDTO represents a persisted reusable Card V2 template in the workspace registry.
type CardTemplateDTO struct {
	ID          string           `json:"id"`
	WorkspaceID string           `json:"workspaceId"`
	Name        string           `json:"name"`
	Description string           `json:"description"`
	Schema      CardTemplateSpec `json:"schema"`
	SampleData  map[string]any   `json:"sampleData"`
	CreatedAt   string           `json:"createdAt"`
	UpdatedAt   string           `json:"updatedAt"`
}

// ServiceCardExtraField maps an arbitrary webhook JSON path onto a rendered card field.
type ServiceCardExtraField struct {
	Label string `json:"label"`
	Path  string `json:"path"`
	Tone  string `json:"tone,omitempty"`
}

// ServiceCardFieldMapping maps third-party JSON payloads into unified Card V2 fields.
type ServiceCardFieldMapping struct {
	TitlePath    string                  `json:"titlePath,omitempty"`
	SummaryPath  string                  `json:"summaryPath,omitempty"`
	SeverityPath string                  `json:"severityPath,omitempty"`
	URLPath      string                  `json:"urlPath,omitempty"`
	CodePath     string                  `json:"codePath,omitempty"`
	ExtraFields  []ServiceCardExtraField `json:"extraFields,omitempty"`
}

// ServiceCardTemplateConfig binds a connector to a reusable CardTemplate or inline declarative Card V2 template.
type ServiceCardTemplateConfig struct {
	TemplateID          string                   `json:"templateId,omitempty"`
	CardTemplate        *CardTemplateSpec        `json:"cardTemplate,omitempty"`
	Theme               string                   `json:"theme,omitempty"` // auto | blue | green | orange | red | carmine | purple | grey
	Size                string                   `json:"size,omitempty"`  // compact | standard | wide
	TitlePrefix         string                   `json:"titlePrefix,omitempty"`
	SourceLabelOverride string                   `json:"sourceLabelOverride,omitempty"`
	ShowMetrics         *bool                    `json:"showMetrics,omitempty"`
	ShowSteps           *bool                    `json:"showSteps,omitempty"`
	ShowCode            *bool                    `json:"showCode,omitempty"`
	AllowAck            *bool                    `json:"allowAck,omitempty"`
	AllowCreateJira     *bool                    `json:"allowCreateJira,omitempty"`
	AllowDismiss        *bool                    `json:"allowDismiss,omitempty"`
	JiraIssueType       string                   `json:"jiraIssueType,omitempty"`
	JiraPriority        string                   `json:"jiraPriority,omitempty"`
	DefaultProjectKey   string                   `json:"defaultProjectKey,omitempty"`
	FieldMapping        *ServiceCardFieldMapping `json:"fieldMapping,omitempty"`
}

var templatePlaceholderRe = regexp.MustCompile(`\{\{\s*([^}]+?)\s*\}\}`)

func makeCardID(prefix string) string {
	return fmt.Sprintf("card-%s-%d-%s", prefix, time.Now().UnixMilli(), uuid.NewString()[:6])
}

func boolDefault(v *bool, fallback bool) bool {
	if v == nil {
		return fallback
	}
	return *v
}

func cardIntPtr(v int) *int    { return &v }
func cardBoolPtr(v bool) *bool { return &v }
func stringAny(v any) string   { return strings.TrimSpace(anyToString(v)) }

func anyToString(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case string:
		return x
	case float64:
		if x == float64(int64(x)) {
			return strconv.FormatInt(int64(x), 10)
		}
		return strconv.FormatFloat(x, 'f', -1, 64)
	case int:
		return strconv.Itoa(x)
	case int64:
		return strconv.FormatInt(x, 10)
	case bool:
		return strconv.FormatBool(x)
	default:
		b, err := json.Marshal(x)
		if err != nil {
			return fmt.Sprint(x)
		}
		return string(b)
	}
}

func multicaAppBaseURL() string {
	for _, env := range []string{"MULTICA_APP_URL", "FRONTEND_ORIGIN"} {
		if raw := strings.TrimRight(strings.TrimSpace(os.Getenv(env)), "/"); raw != "" {
			return raw
		}
	}
	return "http://localhost:3100"
}

func multicaIssueDeepLink(wsSlug, issueID, issueKey string) string {
	slug := strings.TrimSpace(wsSlug)
	if slug == "" {
		slug = "hxim-lab"
	}
	if strings.TrimSpace(issueID) != "" {
		return fmt.Sprintf("%s/%s/issues/%s", multicaAppBaseURL(), slug, issueID)
	}
	if strings.TrimSpace(issueKey) != "" {
		return fmt.Sprintf("%s/%s/issues?issue=%s", multicaAppBaseURL(), slug, issueKey)
	}
	return fmt.Sprintf("%s/%s/issues", multicaAppBaseURL(), slug)
}

// ExtractJSONPath resolves dot-separated paths (e.g. "alert.meta.cluster" or "commits.0.title").
func ExtractJSONPath(obj any, dotPath string) any {
	trimmed := strings.TrimSpace(dotPath)
	if trimmed == "" || obj == nil {
		return nil
	}
	cur := obj
	for _, part := range strings.Split(trimmed, ".") {
		if cur == nil {
			return nil
		}
		switch node := cur.(type) {
		case map[string]any:
			cur = node[part]
		case []any:
			idx, err := strconv.Atoi(part)
			if err != nil || idx < 0 || idx >= len(node) {
				return nil
			}
			cur = node[idx]
		default:
			return nil
		}
	}
	return cur
}

// InterpolateTemplate resolves {{dot.path}} and {{dot.path | fallback}} against data.
func InterpolateTemplate(tmpl string, data map[string]any) string {
	if tmpl == "" || !strings.Contains(tmpl, "{{") {
		return tmpl
	}
	return templatePlaceholderRe.ReplaceAllStringFunc(tmpl, func(match string) string {
		inner := strings.TrimSpace(match[2 : len(match)-2])
		if inner == "" {
			return ""
		}
		pathPart := inner
		fallback := ""
		if idx := strings.Index(inner, "|"); idx >= 0 {
			pathPart = strings.TrimSpace(inner[:idx])
			fallback = strings.TrimSpace(inner[idx+1:])
		}
		if val := ExtractJSONPath(data, pathPart); val != nil {
			if s := strings.TrimSpace(anyToString(val)); s != "" {
				return s
			}
		}
		// Preserve click-time placeholders when no webhook fallback value overrides them.
		if fallback == "" && (pathPart == "actor" || pathPart == "issueKey") {
			return match
		}
		return fallback
	})
}

func interpolateAny(v any, data map[string]any) any {
	switch x := v.(type) {
	case string:
		return InterpolateTemplate(x, data)
	case map[string]any:
		out := make(map[string]any, len(x))
		for k, val := range x {
			out[k] = interpolateAny(val, data)
		}
		return out
	case []any:
		out := make([]any, 0, len(x))
		for _, item := range x {
			out = append(out, interpolateAny(item, data))
		}
		return out
	default:
		return v
	}
}

// NormalizeCardTheme maps arbitrary severity/status/theme values onto supported Card V2 header themes.
func NormalizeCardTheme(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "blue", "green", "orange", "red", "carmine", "grey", "purple":
		return strings.ToLower(strings.TrimSpace(raw))
	case "critical", "p0", "error", "failed", "fatal":
		return "red"
	case "high", "p1", "warn", "warning", "pending":
		return "orange"
	case "ok", "success", "passed", "done", "resolved":
		return "green"
	case "rejected":
		return "carmine"
	case "info", "low", "auto", "":
		return "blue"
	default:
		return "blue"
	}
}

// NormalizeCardSize enforces valid Card V2 width variants.
func NormalizeCardSize(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "compact", "standard", "wide":
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return "standard"
	}
}

var validCardElementTypes = map[string]bool{
	"markdown":    true,
	"fields":      true,
	"metrics":     true,
	"steps":       true,
	"code":        true,
	"collapsible": true,
	"actions":     true,
	"context":     true,
	"note":        true,
	"divider":     true,
}

// NormalizeFeishuCard validates and normalizes any raw FeishuCardDTO (including direct webhook passthroughs).
func NormalizeFeishuCard(raw *FeishuCardDTO) FeishuCardDTO {
	if raw == nil {
		return FeishuCardDTO{
			ID:      makeCardID("card"),
			Version: "2.0",
			Size:    "standard",
			Header:  FeishuCardHeader{Title: "通知卡片", Theme: "blue"},
		}
	}
	card := *raw
	if strings.TrimSpace(card.ID) == "" {
		card.ID = makeCardID("card")
	}
	card.Version = "2.0"
	card.Size = NormalizeCardSize(card.Size)
	card.Header.Theme = NormalizeCardTheme(card.Header.Theme)
	if strings.TrimSpace(card.Header.Title) == "" {
		card.Header.Title = "通知卡片"
	}
	normalized := make([]FeishuCardElement, 0, len(card.Elements))
	for i, el := range card.Elements {
		t := strings.ToLower(strings.TrimSpace(el.Type))
		if !validCardElementTypes[t] {
			continue
		}
		el.Type = t
		if t == "actions" {
			validActions := make([]FeishuCardAction, 0, len(el.Actions))
			for j, act := range el.Actions {
				if strings.TrimSpace(act.Text) == "" {
					continue
				}
				if strings.TrimSpace(act.ID) == "" {
					act.ID = fmt.Sprintf("act-%d-%d", i, j)
				}
				if act.Style != "primary" && act.Style != "danger" {
					act.Style = "default"
				}
				if strings.TrimSpace(act.ActionKey) == "" {
					if strings.TrimSpace(act.URL) != "" {
						act.ActionKey = "OPEN_URL"
					} else {
						act.ActionKey = "RESOLVE_CARD"
					}
				}
				validActions = append(validActions, act)
			}
			if len(validActions) == 0 {
				continue
			}
			el.Actions = validActions
		}
		normalized = append(normalized, el)
	}
	card.Elements = normalized
	return card
}

func resolveArraySlice(data map[string]any, path string) []map[string]any {
	raw := ExtractJSONPath(data, path)
	arr, ok := raw.([]any)
	if !ok {
		return nil
	}
	out := make([]map[string]any, 0, len(arr))
	for _, item := range arr {
		if mp, ok := item.(map[string]any); ok {
			out = append(out, mp)
		}
	}
	return out
}

// RenderCardFromTemplate interpolates a declarative CardTemplateSpec against arbitrary JSON data.
func RenderCardFromTemplate(spec CardTemplateSpec, data map[string]any) FeishuCardDTO {
	if data == nil {
		data = map[string]any{}
	}

	var src *FeishuCardSource
	if spec.Source != nil {
		label := strings.TrimSpace(InterpolateTemplate(spec.Source.Label, data))
		prov := strings.TrimSpace(InterpolateTemplate(spec.Source.Provider, data))
		srcURL := strings.TrimSpace(InterpolateTemplate(spec.Source.URL, data))
		if label != "" || prov != "" {
			if prov == "" {
				prov = "system"
			}
			src = &FeishuCardSource{Provider: prov, Label: label, URL: srcURL}
		}
	}

	header := FeishuCardHeader{
		Title:    strings.TrimSpace(InterpolateTemplate(spec.Header.Title, data)),
		Subtitle: strings.TrimSpace(InterpolateTemplate(spec.Header.Subtitle, data)),
		Theme:    NormalizeCardTheme(InterpolateTemplate(spec.Header.Theme, data)),
		Tag:      strings.TrimSpace(InterpolateTemplate(spec.Header.Tag, data)),
	}

	elements := make([]FeishuCardElement, 0, len(spec.Elements))
	for _, elSpec := range spec.Elements {
		t := strings.ToLower(strings.TrimSpace(elSpec.Type))
		if !validCardElementTypes[t] {
			continue
		}
		el := FeishuCardElement{
			Type:        t,
			MaxLines:    elSpec.MaxLines,
			Columns:     elSpec.Columns,
			Language:    strings.TrimSpace(InterpolateTemplate(elSpec.Language, data)),
			DefaultOpen: elSpec.DefaultOpen,
		}

		switch t {
		case "markdown", "note", "code":
			text := strings.TrimSpace(InterpolateTemplate(elSpec.Content, data))
			if text == "" {
				continue
			}
			el.Content = text

		case "collapsible":
			text := strings.TrimSpace(InterpolateTemplate(elSpec.Content, data))
			if text == "" {
				continue
			}
			title := strings.TrimSpace(InterpolateTemplate(elSpec.Title, data))
			if title == "" {
				title = "查看详情"
			}
			el.Title = title
			el.Content = text

		case "fields":
			fields := make([]FeishuCardField, 0, len(elSpec.Fields))
			if elSpec.FieldsFrom != "" {
				sliceItems := resolveArraySlice(data, elSpec.FieldsFrom)
				if len(sliceItems) > 0 {
					for _, item := range sliceItems {
						lbl := stringAny(item["label"])
						val := stringAny(item["value"])
						if lbl != "" && val != "" {
							copyable, _ := item["copyable"].(bool)
							fields = append(fields, FeishuCardField{
								Label:    lbl,
								Value:    val,
								Tone:     stringAny(item["tone"]),
								Copyable: copyable,
							})
						}
					}
				} else if mp, ok := ExtractJSONPath(data, elSpec.FieldsFrom).(map[string]any); ok {
					keys := make([]string, 0, len(mp))
					for k := range mp {
						keys = append(keys, k)
					}
					sort.Strings(keys)
					for _, k := range keys {
						val := stringAny(mp[k])
						if val != "" {
							fields = append(fields, FeishuCardField{
								Label: k,
								Value: val,
							})
						}
					}
				}
			}
			for _, f := range elSpec.Fields {
				lbl := strings.TrimSpace(InterpolateTemplate(f.Label, data))
				val := strings.TrimSpace(InterpolateTemplate(f.Value, data))
				if lbl != "" && val != "" {
					fields = append(fields, FeishuCardField{
						Label:    lbl,
						Value:    val,
						Tone:     strings.TrimSpace(InterpolateTemplate(f.Tone, data)),
						Copyable: f.Copyable,
					})
				}
			}
			if len(fields) == 0 {
				continue
			}
			el.Fields = fields

		case "metrics":
			metrics := make([]FeishuCardMetric, 0, len(elSpec.Metrics))
			if elSpec.MetricsFrom != "" {
				for _, item := range resolveArraySlice(data, elSpec.MetricsFrom) {
					lbl := stringAny(item["label"])
					val := stringAny(item["value"])
					if lbl != "" && val != "" {
						metrics = append(metrics, FeishuCardMetric{
							Label: lbl,
							Value: val,
							Delta: stringAny(item["delta"]),
							Tone:  stringAny(item["tone"]),
						})
					}
				}
			}
			for _, m := range elSpec.Metrics {
				lbl := strings.TrimSpace(InterpolateTemplate(m.Label, data))
				val := strings.TrimSpace(InterpolateTemplate(m.Value, data))
				if lbl != "" && val != "" {
					metrics = append(metrics, FeishuCardMetric{
						Label: lbl,
						Value: val,
						Delta: strings.TrimSpace(InterpolateTemplate(m.Delta, data)),
						Tone:  strings.TrimSpace(InterpolateTemplate(m.Tone, data)),
					})
				}
			}
			if len(metrics) == 0 {
				continue
			}
			el.Metrics = metrics

		case "steps":
			steps := make([]FeishuCardStep, 0, len(elSpec.Steps))
			if elSpec.StepsFrom != "" {
				for _, item := range resolveArraySlice(data, elSpec.StepsFrom) {
					lbl := stringAny(item["label"])
					if lbl == "" {
						continue
					}
					st := strings.ToLower(stringAny(item["status"]))
					switch st {
					case "passed", "skipped", "success":
						st = "success"
					case "failed", "error":
						st = "failed"
					case "running":
						st = "running"
					default:
						st = "pending"
					}
					steps = append(steps, FeishuCardStep{
						Label:  lbl,
						Status: st,
						Detail: stringAny(item["detail"]),
					})
				}
			}
			for _, s := range elSpec.Steps {
				lbl := strings.TrimSpace(InterpolateTemplate(s.Label, data))
				if lbl != "" {
					steps = append(steps, FeishuCardStep{
						Label:  lbl,
						Status: strings.TrimSpace(InterpolateTemplate(s.Status, data)),
						Detail: strings.TrimSpace(InterpolateTemplate(s.Detail, data)),
					})
				}
			}
			if len(steps) == 0 {
				continue
			}
			el.Steps = steps

		case "context":
			items := make([]FeishuCardContextItem, 0, len(elSpec.Items))
			if elSpec.ItemsFrom != "" {
				for _, item := range resolveArraySlice(data, elSpec.ItemsFrom) {
					lbl := stringAny(item["label"])
					if lbl != "" {
						items = append(items, FeishuCardContextItem{
							Label: lbl,
							Value: stringAny(item["value"]),
						})
					}
				}
			}
			for _, it := range elSpec.Items {
				lbl := strings.TrimSpace(InterpolateTemplate(it.Label, data))
				if lbl != "" {
					items = append(items, FeishuCardContextItem{
						Label: lbl,
						Value: strings.TrimSpace(InterpolateTemplate(it.Value, data)),
					})
				}
			}
			if len(items) == 0 {
				continue
			}
			el.Items = items

		case "actions":
			actions := make([]FeishuCardAction, 0, len(elSpec.Actions))
			for _, act := range elSpec.Actions {
				txt := strings.TrimSpace(InterpolateTemplate(act.Text, data))
				if txt == "" {
					continue
				}
				urlVal := strings.TrimSpace(InterpolateTemplate(act.URL, data))
				if strings.EqualFold(act.ActionKey, "OPEN_URL") && urlVal == "" {
					continue
				}
				var interpolatedPayload map[string]any
				if len(act.Payload) > 0 {
					if mp, ok := interpolateAny(act.Payload, data).(map[string]any); ok {
						interpolatedPayload = mp
					}
				}
				actions = append(actions, FeishuCardAction{
					ID:          act.ID,
					Text:        txt,
					Style:       act.Style,
					ActionKey:   act.ActionKey,
					Payload:     interpolatedPayload,
					URL:         urlVal,
					ConfirmText: strings.TrimSpace(InterpolateTemplate(act.ConfirmText, data)),
				})
			}
			if len(actions) == 0 {
				continue
			}
			el.Actions = actions
		}

		elements = append(elements, el)
	}

	out := FeishuCardDTO{
		ID:       makeCardID("tpl"),
		Version:  "2.0",
		Size:     spec.Size,
		Source:   src,
		JiraKey:  strings.TrimSpace(InterpolateTemplate(spec.JiraKey, data)),
		JiraURL:  strings.TrimSpace(InterpolateTemplate(spec.JiraURL, data)),
		Header:   header,
		Elements: elements,
	}
	return NormalizeFeishuCard(&out)
}

// NormalizeTemplateConfig normalizes connector Card V2 configuration without injecting hardcoded business presets.
func NormalizeTemplateConfig(raw *ServiceCardTemplateConfig) ServiceCardTemplateConfig {
	out := ServiceCardTemplateConfig{
		Theme:             "auto",
		Size:              "standard",
		ShowMetrics:       cardBoolPtr(true),
		ShowSteps:         cardBoolPtr(true),
		ShowCode:          cardBoolPtr(true),
		AllowAck:          cardBoolPtr(false),
		AllowCreateJira:   cardBoolPtr(false),
		AllowDismiss:      cardBoolPtr(false),
		JiraIssueType:     "TASK",
		JiraPriority:      "HIGH",
		DefaultProjectKey: "HXIM",
		FieldMapping:      &ServiceCardFieldMapping{},
	}
	if raw == nil {
		return out
	}
	out.TemplateID = strings.TrimSpace(raw.TemplateID)
	if raw.CardTemplate != nil {
		out.CardTemplate = raw.CardTemplate
	}
	if strings.TrimSpace(raw.Theme) != "" {
		out.Theme = strings.TrimSpace(raw.Theme)
	}
	if strings.TrimSpace(raw.Size) != "" {
		out.Size = strings.TrimSpace(raw.Size)
	}
	out.TitlePrefix = strings.TrimSpace(raw.TitlePrefix)
	out.SourceLabelOverride = strings.TrimSpace(raw.SourceLabelOverride)
	if raw.ShowMetrics != nil {
		out.ShowMetrics = raw.ShowMetrics
	}
	if raw.ShowSteps != nil {
		out.ShowSteps = raw.ShowSteps
	}
	if raw.ShowCode != nil {
		out.ShowCode = raw.ShowCode
	}
	if raw.AllowAck != nil {
		out.AllowAck = raw.AllowAck
	}
	if raw.AllowCreateJira != nil {
		out.AllowCreateJira = raw.AllowCreateJira
	}
	if raw.AllowDismiss != nil {
		out.AllowDismiss = raw.AllowDismiss
	}
	if strings.TrimSpace(raw.JiraIssueType) != "" {
		out.JiraIssueType = strings.TrimSpace(raw.JiraIssueType)
	}
	if strings.TrimSpace(raw.JiraPriority) != "" {
		out.JiraPriority = strings.TrimSpace(raw.JiraPriority)
	}
	if strings.TrimSpace(raw.DefaultProjectKey) != "" {
		out.DefaultProjectKey = strings.TrimSpace(raw.DefaultProjectKey)
	}
	if raw.FieldMapping != nil {
		out.FieldMapping = &ServiceCardFieldMapping{
			TitlePath:    strings.TrimSpace(raw.FieldMapping.TitlePath),
			SummaryPath:  strings.TrimSpace(raw.FieldMapping.SummaryPath),
			SeverityPath: strings.TrimSpace(raw.FieldMapping.SeverityPath),
			URLPath:      strings.TrimSpace(raw.FieldMapping.URLPath),
			CodePath:     strings.TrimSpace(raw.FieldMapping.CodePath),
		}
		for _, ef := range raw.FieldMapping.ExtraFields {
			if strings.TrimSpace(ef.Label) != "" && strings.TrimSpace(ef.Path) != "" {
				out.FieldMapping.ExtraFields = append(out.FieldMapping.ExtraFields, ServiceCardExtraField{
					Label: strings.TrimSpace(ef.Label),
					Path:  strings.TrimSpace(ef.Path),
					Tone:  strings.TrimSpace(ef.Tone),
				})
			}
		}
	}
	return out
}

func hasActionKey(actions []FeishuCardAction, key string) bool {
	for _, a := range actions {
		if a.ActionKey == key {
			return true
		}
	}
	return false
}

// buildGenericPayloadSpec constructs a clean, unopinionated CardTemplateSpec from arbitrary webhook JSON & optional FieldMapping.
func buildGenericPayloadSpec(provider string, body map[string]any, tpl ServiceCardTemplateConfig, connectorName string) (CardTemplateSpec, map[string]any) {
	mapping := tpl.FieldMapping
	if mapping == nil {
		mapping = &ServiceCardFieldMapping{}
	}

	enriched := make(map[string]any, len(body)+8)
	for k, v := range body {
		enriched[k] = v
	}
	if v := ExtractJSONPath(body, mapping.TitlePath); v != nil && stringAny(v) != "" {
		enriched["title"] = stringAny(v)
	}
	if v := ExtractJSONPath(body, mapping.SummaryPath); v != nil && stringAny(v) != "" {
		enriched["summary"] = stringAny(v)
	}
	if v := ExtractJSONPath(body, mapping.SeverityPath); v != nil && stringAny(v) != "" {
		enriched["severity"] = stringAny(v)
	}
	if v := ExtractJSONPath(body, mapping.URLPath); v != nil && stringAny(v) != "" {
		enriched["url"] = stringAny(v)
	}
	if v := ExtractJSONPath(body, mapping.CodePath); v != nil && stringAny(v) != "" {
		enriched["code"] = stringAny(v)
	}

	title := firstNonEmptyString(enriched, "title", "name", "subject", "eventName")
	if title == "" {
		if connectorName != "" {
			title = connectorName
		} else {
			title = "Webhook 消息通知"
		}
	}
	enriched["title"] = title

	summary := firstNonEmptyString(enriched, "summary", "message", "content", "detail", "description")
	enriched["summary"] = summary

	severity := strings.ToUpper(firstNonEmptyString(enriched, "severity", "level", "status"))
	enriched["severity"] = severity

	srcURL := firstNonEmptyString(enriched, "url", "sourceUrl", "link")
	enriched["url"] = srcURL

	code := firstNonEmptyString(enriched, "code", "stacktrace", "logSnippet", "log")
	enriched["code"] = code

	var mappedFields []FeishuCardField
	for _, ef := range mapping.ExtraFields {
		if val := ExtractJSONPath(body, ef.Path); val != nil && stringAny(val) != "" {
			tone := ef.Tone
			if tone == "" {
				tone = "default"
			}
			mappedFields = append(mappedFields, FeishuCardField{
				Label: ef.Label,
				Value: stringAny(val),
				Tone:  tone,
			})
		}
	}

	// Auto-collect top-level scalar keys when no explicit extraFields or structured `fields` array were provided.
	if len(mappedFields) == 0 {
		if _, hasArr := enriched["fields"].([]any); !hasArr {
			ignored := map[string]bool{
				"title": true, "name": true, "subject": true, "eventName": true,
				"summary": true, "message": true, "content": true, "detail": true, "description": true,
				"severity": true, "level": true, "url": true, "sourceUrl": true, "link": true,
				"code": true, "stacktrace": true, "logSnippet": true, "log": true,
				"subtitle": true, "theme": true, "connectorId": true, "channelId": true,
			}
			keys := make([]string, 0, len(enriched))
			for k := range enriched {
				if !ignored[k] {
					keys = append(keys, k)
				}
			}
			sort.Strings(keys)
			for _, k := range keys {
				if len(mappedFields) >= 8 {
					break
				}
				switch v := enriched[k].(type) {
				case string, float64, int, int64, bool:
					val := stringAny(v)
					if val != "" {
						mappedFields = append(mappedFields, FeishuCardField{Label: k, Value: val})
					}
				}
			}
		}
	}

	elements := []CardTemplateElementSpec{}
	if summary != "" {
		elements = append(elements, CardTemplateElementSpec{Type: "markdown", Content: "{{summary}}"})
	}
	if len(mappedFields) > 0 {
		elements = append(elements, CardTemplateElementSpec{
			Type:       "fields",
			Columns:    cardIntPtr(2),
			FieldsFrom: "fields",
			Fields:     mappedFields,
		})
	} else {
		elements = append(elements, CardTemplateElementSpec{
			Type:       "fields",
			Columns:    cardIntPtr(2),
			FieldsFrom: "fields",
		})
	}
	elements = append(elements,
		CardTemplateElementSpec{Type: "metrics", MetricsFrom: "metrics"},
		CardTemplateElementSpec{Type: "steps", StepsFrom: "steps"},
	)
	if code != "" {
		elements = append(elements, CardTemplateElementSpec{Type: "code", Language: "text", Content: "{{code}}"})
	}

	sourceLabel := connectorName
	if sourceLabel == "" && provider != "" && provider != "custom" {
		sourceLabel = strings.ToUpper(provider)
	}
	theme := tpl.Theme
	if theme == "" || theme == "auto" {
		if rawTheme := stringAny(enriched["theme"]); rawTheme != "" {
			theme = rawTheme
		} else {
			theme = severity
		}
	}

	return CardTemplateSpec{
		Version: "2.0",
		Size:    tpl.Size,
		Source:  &FeishuCardSource{Provider: firstNonEmptyOr(provider, "system"), Label: sourceLabel, URL: "{{url}}"},
		Header: FeishuCardHeader{
			Title:    "{{title}}",
			Subtitle: stringAny(enriched["subtitle"]),
			Theme:    NormalizeCardTheme(theme),
			Tag:      severity,
		},
		Elements: elements,
	}, enriched
}

func firstNonEmptyString(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if s := stringAny(m[k]); s != "" {
			return s
		}
	}
	return ""
}

func firstNonEmptyOr(v, fallback string) string {
	if strings.TrimSpace(v) != "" {
		return strings.TrimSpace(v)
	}
	return fallback
}

// BuildCardFromConnectorTemplate builds a Card V2 payload from:
// 1. Direct `card` JSON object passthrough in payload
// 2. Bound/inline declarative `CardTemplateSpec` (`cardTemplate`)
// 3. Generic JSON / FieldMapping fallback (zero hardcoded business presets)
func BuildCardFromConnectorTemplate(
	provider string,
	body map[string]any,
	appBaseURL string,
	rawTpl *ServiceCardTemplateConfig,
	connectorName string,
) FeishuCardDTO {
	if body == nil {
		body = map[string]any{}
	}
	normProvider := strings.ToLower(strings.TrimSpace(provider))
	tpl := NormalizeTemplateConfig(rawTpl)

	// 1. Direct Card V2 passthrough if caller already sent a `card` payload.
	if rawCardMap, ok := body["card"].(map[string]any); ok {
		interpolated := interpolateAny(rawCardMap, body)
		if b, err := json.Marshal(interpolated); err == nil {
			var directCard FeishuCardDTO
			if json.Unmarshal(b, &directCard) == nil {
				return NormalizeFeishuCard(&directCard)
			}
		}
	}

	// 2. Explicit declarative CardTemplateSpec OR generic fallback translated into CardTemplateSpec.
	var spec CardTemplateSpec
	dataCtx := body
	if tpl.CardTemplate != nil {
		spec = *tpl.CardTemplate
	} else {
		spec, dataCtx = buildGenericPayloadSpec(normProvider, body, tpl, connectorName)
	}

	card := RenderCardFromTemplate(spec, dataCtx)

	// Apply template visibility / branding overrides cleanly.
	if !boolDefault(tpl.ShowMetrics, true) || !boolDefault(tpl.ShowSteps, true) || !boolDefault(tpl.ShowCode, true) {
		filtered := make([]FeishuCardElement, 0, len(card.Elements))
		for _, el := range card.Elements {
			if el.Type == "metrics" && !boolDefault(tpl.ShowMetrics, true) {
				continue
			}
			if el.Type == "steps" && !boolDefault(tpl.ShowSteps, true) {
				continue
			}
			if el.Type == "code" && !boolDefault(tpl.ShowCode, true) {
				continue
			}
			filtered = append(filtered, el)
		}
		card.Elements = filtered
	}
	if tpl.Theme != "" && tpl.Theme != "auto" {
		card.Header.Theme = NormalizeCardTheme(tpl.Theme)
	}
	if tpl.Size != "" {
		card.Size = NormalizeCardSize(tpl.Size)
	}
	if tpl.TitlePrefix != "" && !strings.HasPrefix(card.Header.Title, tpl.TitlePrefix) {
		card.Header.Title = tpl.TitlePrefix + " " + card.Header.Title
	}
	if tpl.SourceLabelOverride != "" {
		if card.Source == nil {
			card.Source = &FeishuCardSource{Provider: firstNonEmptyOr(normProvider, "system")}
		}
		card.Source.Label = tpl.SourceLabelOverride
	}

	// Optional connector-level helper action buttons when explicitly toggled on and not already declared in template.
	var existingActions []FeishuCardAction
	actionsIdx := -1
	for idx, el := range card.Elements {
		if el.Type == "actions" {
			actionsIdx = idx
			existingActions = append(existingActions, el.Actions...)
			break
		}
	}
	if boolDefault(tpl.AllowAck, false) && !hasActionKey(existingActions, "RESOLVE_CARD") && !hasActionKey(existingActions, "ACKNOWLEDGE_ALERT") {
		existingActions = append([]FeishuCardAction{{
			ID:        "btn-resolve",
			Text:      "确认处理",
			Style:     "primary",
			ActionKey: "RESOLVE_CARD",
			Payload:   map[string]any{"resolvedTheme": "green"},
		}}, existingActions...)
	}
	if boolDefault(tpl.AllowCreateJira, false) && !hasActionKey(existingActions, "CREATE_JIRA_ISSUE") && !hasActionKey(existingActions, "CREATE_MULTICA_ISSUE") && !hasActionKey(existingActions, "CREATE_ISSUE") {
		projectKey := tpl.DefaultProjectKey
		if projectKey == "" {
			projectKey = firstNonEmptyOr(stringAny(dataCtx["projectKey"]), "HXIM")
		}
		existingActions = append(existingActions, FeishuCardAction{
			ID:        "btn-to-issue",
			Text:      "转为任务",
			Style:     "default",
			ActionKey: "CREATE_JIRA_ISSUE",
			Payload: map[string]any{
				"projectKey":  projectKey,
				"title":       card.Header.Title,
				"description": firstNonEmptyString(dataCtx, "summary", "message", "content"),
				"priority":    strings.ToLower(tpl.JiraPriority),
			},
		})
	}
	if boolDefault(tpl.AllowDismiss, false) && !hasActionKey(existingActions, "DISMISS_CARD") {
		existingActions = append(existingActions, FeishuCardAction{
			ID:        "btn-dismiss",
			Text:      "忽略",
			Style:     "default",
			ActionKey: "DISMISS_CARD",
		})
	}
	if len(existingActions) > 0 {
		if actionsIdx >= 0 {
			card.Elements[actionsIdx].Actions = existingActions
		} else {
			card.Elements = append(card.Elements, FeishuCardElement{
				Type:    "actions",
				Actions: existingActions,
			})
		}
	}

	return card
}

// WorkflowGateCardParams configures a workflow gate notification card in HXIM.
type WorkflowGateCardParams struct {
	Event       string
	Issue       db.Issue
	WorkspaceID string
	WsSlug      string
	State       *IssueRdStateDTO
	GateType    string
	GateLabel   string
	Decision    string
	ActorName   string
	Template    *CardTemplateSpec
}

// BuildWorkflowGateCard renders a workflow gate Card V2 using either a workspace custom template or the standard gate CardTemplateSpec.
func BuildWorkflowGateCard(p WorkflowGateCardParams) FeishuCardDTO {
	s := p.State
	multicaURL := multicaIssueDeepLink(p.WsSlug, s.IssueID, s.IssueKey)
	projectTag := textPtrValue(s.ProjectKey)
	if projectTag == "" {
		projectTag = "WORKFLOW"
	}

	gateLabel := strings.TrimSpace(p.GateLabel)
	if gateLabel == "" {
		gateLabel = textPtrValue(s.GateLabel)
	}
	isQA := p.Event != "plan_gate_pending"
	if gateLabel == "" {
		if isQA {
			gateLabel = "验收与放行门禁"
		} else {
			gateLabel = "方案与执行前确认"
		}
	}

	summary := ""
	if isQA {
		summary = strings.TrimSpace(textPtrValue(s.QaSummary))
		if summary == "" {
			summary = fmt.Sprintf("任务 **%s · %s** 检查清单已就绪，请复核后决定是否放行。", s.IssueKey, s.IssueTitle)
		}
	} else {
		summary = strings.TrimSpace(textPtrValue(s.PlanSummary))
		if summary == "" {
			summary = fmt.Sprintf("任务 **%s · %s** 已提交至门禁【%s】，请核对方案并决定是否放行。", s.IssueKey, s.IssueTitle, gateLabel)
		}
	}

	steps := make([]any, 0, len(s.QaChecks))
	allPassed := true
	for _, chk := range s.QaChecks {
		st := "pending"
		switch chk.Status {
		case "passed", "skipped":
			st = "success"
		case "failed":
			st = "failed"
			allPassed = false
		case "running":
			st = "running"
			allPassed = false
		default:
			allPassed = false
		}
		steps = append(steps, map[string]any{
			"label":  chk.Label,
			"status": st,
			"detail": chk.Detail,
		})
	}

	theme := "blue"
	if isQA {
		if allPassed {
			theme = "green"
		} else {
			theme = "orange"
		}
	}

	deliverablesDesc := ""
	if s.DeliverablesCount > 0 {
		deliverablesDesc = fmt.Sprintf("%d 项（含 %d 张图片）", s.DeliverablesCount, s.ImageDeliverablesCount)
	}
	planFilesMarkdown := ""
	if len(s.PlanFiles) > 0 {
		planFilesMarkdown = "- `" + strings.Join(s.PlanFiles, "`\n- `") + "`"
	}

	gateData := map[string]any{
		"event":        p.Event,
		"issueId":      s.IssueID,
		"issueKey":     s.IssueKey,
		"issueTitle":   s.IssueTitle,
		"projectTag":   projectTag,
		"gateType":     p.GateType,
		"gateLabel":    gateLabel,
		"summary":      summary,
		"assigneeName": textPtrValue(s.AssigneeName),
		"branch":       textPtrValue(s.WorktreeBranch),
		"deliverables": deliverablesDesc,
		"planFiles":    planFilesMarkdown,
		"steps":        steps,
		"theme":        theme,
		"multicaUrl":   multicaURL,
	}

	if p.Template != nil {
		card := RenderCardFromTemplate(*p.Template, gateData)
		if card.JiraKey == "" {
			card.JiraKey = s.IssueKey
		}
		if card.JiraURL == "" {
			card.JiraURL = multicaURL
		}
		return card
	}

	approveKey, rejectKey := "MULTICA_APPROVE_PLAN_GATE", "MULTICA_REJECT_PLAN_GATE"
	approveText, rejectText := "批准放行", "打回补充"
	if isQA {
		approveKey, rejectKey = "MULTICA_APPROVE_QA_GATE", "MULTICA_REJECT_QA_GATE"
		approveText, rejectText = "通过并放行", "打回返工"
	}

	defaultSpec := CardTemplateSpec{
		Version: "2.0",
		Size:    "standard",
		Source:  &FeishuCardSource{Provider: "agent", Label: "Multica 流程门禁", URL: "{{multicaUrl}}"},
		JiraKey: "{{issueKey}}",
		JiraURL: "{{multicaUrl}}",
		Header: FeishuCardHeader{
			Title:    "{{gateLabel}} · {{issueKey}}",
			Subtitle: "{{issueTitle}}",
			Theme:    theme,
			Tag:      "{{projectTag}}",
		},
		Elements: []CardTemplateElementSpec{
			{Type: "markdown", Content: "{{summary}}"},
			{
				Type:    "fields",
				Columns: cardIntPtr(2),
				Fields: []FeishuCardField{
					{Label: "任务编号", Value: "{{issueKey}}", Tone: "blue", Copyable: true},
					{Label: "当前阶段", Value: "{{gateLabel}}", Tone: theme},
					{Label: "负责人 / Agent", Value: "{{assigneeName}}"},
					{Label: "关联分支", Value: "{{branch}}", Copyable: true},
					{Label: "产出交付物", Value: "{{deliverables}}"},
				},
			},
			{Type: "steps", StepsFrom: "steps"},
			{
				Type:        "collapsible",
				Title:       fmt.Sprintf("涉及文件清单（%d 项）", len(s.PlanFiles)),
				DefaultOpen: cardBoolPtr(false),
				Content:     "{{planFiles}}",
			},
			{
				Type: "actions",
				Actions: []FeishuCardAction{
					{
						ID:        "btn-approve-gate",
						Text:      approveText,
						Style:     "primary",
						ActionKey: approveKey,
						Payload:   map[string]any{"issueId": "{{issueId}}", "issueKey": "{{issueKey}}"},
					},
					{
						ID:        "btn-reject-gate",
						Text:      rejectText,
						Style:     "danger",
						ActionKey: rejectKey,
						Payload:   map[string]any{"issueId": "{{issueId}}", "issueKey": "{{issueKey}}"},
					},
					{
						ID:        "btn-open-multica",
						Text:      "在工作台查看",
						Style:     "default",
						ActionKey: "OPEN_URL",
						URL:       "{{multicaUrl}}",
					},
				},
			},
		},
	}

	card := RenderCardFromTemplate(defaultSpec, gateData)
	prefix := "gate"
	if isQA {
		prefix = "release"
	}
	card.ID = makeCardID(prefix)
	return card
}

func (h *Handler) resolveDefaultHximChannelID(ctx context.Context, wsUUID pgtype.UUID, projectID pgtype.UUID, preferredChannelID string) (string, *CardTemplateSpec) {
	var gateSpec *CardTemplateSpec
	if projectID.Valid {
		var enabled bool
		var defChan, gateTplID pgtype.Text
		err := h.DB.QueryRow(ctx, `
			SELECT enabled, default_channel_id, gate_template_id
			FROM im_integration_config
			WHERE project_id = $1
		`, projectID).Scan(&enabled, &defChan, &gateTplID)
		if err == nil {
			if gateTplID.Valid && strings.TrimSpace(gateTplID.String) != "" {
				if tplDTO, tErr := h.loadCardTemplateByID(ctx, strings.TrimSpace(gateTplID.String)); tErr == nil {
					s := tplDTO.Schema
					gateSpec = &s
				}
			}
			if !enabled {
				return "", gateSpec
			}
			if strings.TrimSpace(preferredChannelID) == "" && defChan.Valid && strings.TrimSpace(defChan.String) != "" {
				preferredChannelID = strings.TrimSpace(defChan.String)
			}
		}
	}
	if cid := strings.TrimSpace(preferredChannelID); cid != "" {
		var exists bool
		if h.DB.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM im_channel WHERE id = $1)`, cid).Scan(&exists) == nil && exists {
			return cid, gateSpec
		}
	}
	if projectID.Valid {
		var projChan string
		if h.DB.QueryRow(ctx, `
			SELECT id FROM im_channel
			WHERE workspace_id = $1 AND project_id = $2
			ORDER BY is_pinned DESC, created_at ASC LIMIT 1
		`, wsUUID, projectID).Scan(&projChan) == nil && projChan != "" {
			return projChan, gateSpec
		}
	}
	var fallback string
	_ = h.DB.QueryRow(ctx, `
		SELECT id FROM im_channel
		WHERE workspace_id = $1 AND type = 'group'
		ORDER BY CASE WHEN category = 'permanent' THEN 0 ELSE 1 END, is_pinned DESC, created_at ASC
		LIMIT 1
	`, wsUUID).Scan(&fallback)
	return fallback, gateSpec
}

// deliverWorkflowGateCardToHxim writes and broadcasts a Workflow Gate card directly inside Multica DB + IM SSE hub.
func (h *Handler) deliverWorkflowGateCardToHxim(
	ctx context.Context,
	issue db.Issue,
	state *IssueRdStateDTO,
	event, gateType, decision, actorName string,
) {
	if state == nil || h.DB == nil {
		return
	}
	var wsSlug string
	_ = h.DB.QueryRow(ctx, `SELECT slug FROM workspace WHERE id = $1`, issue.WorkspaceID).Scan(&wsSlug)

	if event == "gate_resolved" {
		if msgID := textPtrValue(state.HximCardMessageID); msgID != "" {
			resolvedText := fmt.Sprintf("已由 %s 批准通过", actorName)
			theme := "green"
			if decision == "rejected" {
				resolvedText = fmt.Sprintf("已由 %s 打回修改", actorName)
				theme = "carmine"
			}
			_ = h.resolveChannelCardDirect(ctx, textPtrValue(state.HximChannelID), msgID, actorName, resolvedText, theme)
		}
		return
	}

	channelID, gateSpec := h.resolveDefaultHximChannelID(ctx, issue.WorkspaceID, issue.ProjectID, textPtrValue(state.HximChannelID))
	if channelID == "" {
		return
	}

	card := BuildWorkflowGateCard(WorkflowGateCardParams{
		Event:       event,
		Issue:       issue,
		WorkspaceID: uuidToString(issue.WorkspaceID),
		WsSlug:      wsSlug,
		State:       state,
		GateType:    gateType,
		GateLabel:   textPtrValue(state.GateLabel),
		Decision:    decision,
		ActorName:   actorName,
		Template:    gateSpec,
	})

	senderID := "bot-log"
	if state.AssigneeType != nil && *state.AssigneeType == "agent" && state.AssigneeID != nil && *state.AssigneeID != "" {
		senderID = *state.AssigneeID
	} else {
		var anyAgent pgtype.UUID
		if h.DB.QueryRow(ctx, `SELECT id FROM agent WHERE workspace_id = $1 AND archived_at IS NULL ORDER BY created_at ASC LIMIT 1`, issue.WorkspaceID).Scan(&anyAgent) == nil && anyAgent.Valid {
			senderID = uuidToString(anyAgent)
		}
	}

	summaryPreview := fmt.Sprintf("[%s] %s", card.Header.Title, state.IssueTitle)
	msgDTO, err := h.insertImMessageDirect(ctx, ImInsertParams{
		ChannelID:  channelID,
		SenderType: "agent",
		SenderID:   senderID,
		Kind:       "CARD",
		Content:    summaryPreview,
		Card:       &card,
	})
	if err != nil {
		slog.Warn("deliver workflow gate card to HXIM failed", "error", err, "issue_id", state.IssueID)
		return
	}

	_, _ = h.DB.Exec(ctx, `
		UPDATE issue_rd_state
		SET hxim_channel_id = $2,
			hxim_card_message_id = $3,
			updated_at = NOW()
		WHERE issue_id = $1
	`, issue.ID, channelID, msgDTO.ID)
	ch := channelID
	msgID := msgDTO.ID
	state.HximChannelID = &ch
	state.HximCardMessageID = &msgID
}
