package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
)

type promptSourceRecord struct {
	ID             string     `json:"id"`
	Name           string     `json:"name"`
	URL            string     `json:"url"`
	Homepage       string     `json:"homepage"`
	Enabled        bool       `json:"enabled"`
	VisibleToUsers bool       `json:"visibleToUsers"`
	BuiltIn        bool       `json:"builtIn"`
	SortOrder      int        `json:"sortOrder"`
	ItemCount      int        `json:"itemCount"`
	LastSuccessAt  *time.Time `json:"lastSuccessAt"`
	LastError      string     `json:"lastError"`
	CreatedAt      time.Time  `json:"createdAt"`
	UpdatedAt      time.Time  `json:"updatedAt"`
}

type promptItemRecord struct {
	ID                 string   `json:"id"`
	Title              string   `json:"title"`
	Prompt             string   `json:"prompt"`
	Description        string   `json:"description"`
	CoverURL           string   `json:"coverUrl"`
	ReferenceImageURLs []string `json:"referenceImageUrls"`
	Tags               []string `json:"tags"`
	SourceURL          string   `json:"sourceUrl"`
	SourceID           string   `json:"sourceId"`
	Category           string   `json:"category"`
	GithubURL          string   `json:"githubUrl"`
}

func (a *app) listPromptSources(c *gin.Context) {
	if _, ok := a.currentUser(c); !ok {
		fail(c, http.StatusUnauthorized, "请先登录")
		return
	}
	rows, err := a.db.Query(c, "SELECT id, name, url, homepage, enabled, visible_to_users, built_in, sort_order, item_count, last_success_at, last_error, created_at, updated_at FROM prompt_sources WHERE enabled=TRUE AND visible_to_users=TRUE ORDER BY sort_order ASC, created_at ASC")
	if err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源读取失败")
		return
	}
	defer rows.Close()
	c.JSON(http.StatusOK, gin.H{"items": scanPromptSources(rows)})
}

func (a *app) listAdminPromptSources(c *gin.Context) {
	if _, ok := a.requireAdmin(c); !ok {
		return
	}
	rows, err := a.db.Query(c, "SELECT id, name, url, homepage, enabled, visible_to_users, built_in, sort_order, item_count, last_success_at, last_error, created_at, updated_at FROM prompt_sources ORDER BY sort_order ASC, created_at ASC")
	if err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源读取失败")
		return
	}
	defer rows.Close()
	c.JSON(http.StatusOK, gin.H{"items": scanPromptSources(rows)})
}

func scanPromptSources(rows pgx.Rows) []promptSourceRecord {
	items := []promptSourceRecord{}
	for rows.Next() {
		var item promptSourceRecord
		if rows.Scan(&item.ID, &item.Name, &item.URL, &item.Homepage, &item.Enabled, &item.VisibleToUsers, &item.BuiltIn, &item.SortOrder, &item.ItemCount, &item.LastSuccessAt, &item.LastError, &item.CreatedAt, &item.UpdatedAt) == nil {
			items = append(items, item)
		}
	}
	return items
}

func (a *app) createAdminPromptSource(c *gin.Context) {
	admin, ok := a.requireAdmin(c)
	if !ok {
		return
	}
	var request struct {
		Name           string `json:"name"`
		URL            string `json:"url"`
		Homepage       string `json:"homepage"`
		Enabled        *bool  `json:"enabled"`
		VisibleToUsers *bool  `json:"visibleToUsers"`
		SortOrder      *int   `json:"sortOrder"`
	}
	if c.ShouldBindJSON(&request) != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	name, sourceURL, homepage, valid := normalizePromptSourceInput(request.Name, request.URL, request.Homepage)
	if !valid {
		fail(c, http.StatusBadRequest, "请填写有效的提示词来源名称和 JSON URL")
		return
	}
	id, err := randomUUID()
	if err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源创建失败")
		return
	}
	enabled := true
	if request.Enabled != nil {
		enabled = *request.Enabled
	}
	visible := enabled
	if request.VisibleToUsers != nil {
		visible = *request.VisibleToUsers
	}
	sortOrder := 1
	if request.SortOrder != nil {
		sortOrder = *request.SortOrder
	} else if err = a.db.QueryRow(c, "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM prompt_sources").Scan(&sortOrder); err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源创建失败")
		return
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源创建失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	if _, err = tx.Exec(c, "INSERT INTO prompt_sources (id, name, url, homepage, enabled, visible_to_users, built_in, sort_order) VALUES ($1,$2,$3,$4,$5,$6,FALSE,$7)", id, name, sourceURL, homepage, enabled, visible, sortOrder); err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源创建失败")
		return
	}
	if err = writeAdminAudit(c, tx, admin.ID, "prompt_source.create", "prompt_source", id, map[string]any{"name": name, "url": sourceURL, "homepage": homepage, "enabled": enabled, "visibleToUsers": visible, "sortOrder": sortOrder}); err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源日志创建失败")
		return
	}
	if err = tx.Commit(c); err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源创建失败")
		return
	}
	c.JSON(http.StatusCreated, gin.H{"id": id})
}

func (a *app) updateAdminPromptSource(c *gin.Context) {
	admin, ok := a.requireAdmin(c)
	if !ok {
		return
	}
	var request struct {
		Name           *string `json:"name"`
		URL            *string `json:"url"`
		Homepage       *string `json:"homepage"`
		Enabled        *bool   `json:"enabled"`
		VisibleToUsers *bool   `json:"visibleToUsers"`
		SortOrder      *int    `json:"sortOrder"`
	}
	if c.ShouldBindJSON(&request) != nil {
		fail(c, http.StatusBadRequest, "请求格式不正确")
		return
	}
	var before promptSourceRecord
	if err := a.db.QueryRow(c, "SELECT id, name, url, homepage, enabled, visible_to_users, built_in, sort_order, item_count, last_success_at, last_error, created_at, updated_at FROM prompt_sources WHERE id=$1", c.Param("id")).Scan(&before.ID, &before.Name, &before.URL, &before.Homepage, &before.Enabled, &before.VisibleToUsers, &before.BuiltIn, &before.SortOrder, &before.ItemCount, &before.LastSuccessAt, &before.LastError, &before.CreatedAt, &before.UpdatedAt); err != nil {
		fail(c, http.StatusNotFound, "提示词来源不存在")
		return
	}
	name, sourceURL, homepage := before.Name, before.URL, before.Homepage
	if request.Name != nil {
		name = *request.Name
	}
	if request.URL != nil {
		sourceURL = *request.URL
	}
	if request.Homepage != nil {
		homepage = *request.Homepage
	}
	if request.Enabled != nil && request.VisibleToUsers == nil {
		request.VisibleToUsers = request.Enabled
	}
	var valid bool
	name, sourceURL, homepage, valid = normalizePromptSourceInput(name, sourceURL, homepage)
	if !valid {
		fail(c, http.StatusBadRequest, "请填写有效的提示词来源名称和 JSON URL")
		return
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源保存失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	result, err := tx.Exec(c, "UPDATE prompt_sources SET name=$1, url=$2, homepage=$3, enabled=COALESCE($4,enabled), visible_to_users=COALESCE($5,visible_to_users), sort_order=COALESCE($6,sort_order), updated_at=NOW() WHERE id=$7", name, sourceURL, homepage, request.Enabled, request.VisibleToUsers, request.SortOrder, c.Param("id"))
	if err != nil || result.RowsAffected() == 0 {
		fail(c, http.StatusInternalServerError, "提示词来源保存失败")
		return
	}
	if err = writeAdminAudit(c, tx, admin.ID, "prompt_source.update", "prompt_source", c.Param("id"), map[string]any{"before": before, "after": map[string]any{"name": name, "url": sourceURL, "homepage": homepage, "enabled": request.Enabled, "visibleToUsers": request.VisibleToUsers, "sortOrder": request.SortOrder}}); err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源日志创建失败")
		return
	}
	if err = tx.Commit(c); err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源保存失败")
		return
	}
	c.Status(http.StatusNoContent)
}

func (a *app) deleteAdminPromptSource(c *gin.Context) {
	admin, ok := a.requireAdmin(c)
	if !ok {
		return
	}
	tx, err := a.db.BeginTx(c, pgx.TxOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源删除失败")
		return
	}
	defer func() { _ = tx.Rollback(c) }()
	var name string
	if err = tx.QueryRow(c, "SELECT name FROM prompt_sources WHERE id=$1", c.Param("id")).Scan(&name); err != nil {
		fail(c, http.StatusNotFound, "提示词来源不存在")
		return
	}
	if _, err = tx.Exec(c, "DELETE FROM prompt_sources WHERE id=$1", c.Param("id")); err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源删除失败")
		return
	}
	if err = writeAdminAudit(c, tx, admin.ID, "prompt_source.delete", "prompt_source", c.Param("id"), map[string]any{"name": name}); err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源日志创建失败")
		return
	}
	if err = tx.Commit(c); err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源删除失败")
		return
	}
	c.Status(http.StatusNoContent)
}

func (a *app) listPrompts(c *gin.Context) {
	if _, ok := a.currentUser(c); !ok {
		fail(c, http.StatusUnauthorized, "请先登录")
		return
	}
	a.listPromptItems(c, false)
}

func (a *app) listAdminPromptItems(c *gin.Context) {
	if _, ok := a.requireAdmin(c); !ok {
		return
	}
	a.listPromptItems(c, true)
}

func (a *app) listPromptItems(c *gin.Context, admin bool) {
	page := positiveQueryInt(c, "page", 1, 1, 100000)
	pageSize := positiveQueryInt(c, "pageSize", 20, 1, 100)
	keyword := strings.ToLower(strings.TrimSpace(c.Query("keyword")))
	category := strings.TrimSpace(c.Query("category"))
	tags := c.QueryArray("tag")
	where := []string{"1=1"}
	args := []any{}
	if !admin {
		where = append(where, "s.enabled=TRUE AND s.visible_to_users=TRUE")
	}
	sourceID := strings.TrimSpace(c.Param("id"))
	if sourceID == "" {
		sourceID = strings.TrimSpace(c.Query("sourceId"))
	}
	if sourceID != "" {
		args = append(args, sourceID)
		where = append(where, fmt.Sprintf("s.id=$%d", len(args)))
	}
	for _, hiddenSourceID := range c.QueryArray("hiddenSourceId") {
		hiddenSourceID = strings.TrimSpace(hiddenSourceID)
		if hiddenSourceID == "" {
			continue
		}
		args = append(args, hiddenSourceID)
		where = append(where, fmt.Sprintf("s.id<>$%d", len(args)))
	}
	if category != "" && category != "全部" && category != "all" {
		args = append(args, category)
		where = append(where, fmt.Sprintf("s.name=$%d", len(args)))
	}
	if keyword != "" {
		args = append(args, "%"+keyword+"%")
		where = append(where, fmt.Sprintf("LOWER(i.title || ' ' || i.prompt || ' ' || i.description || ' ' || s.name || ' ' || array_to_string(i.tags, ' ')) LIKE $%d", len(args)))
	}
	for _, tag := range tags {
		tag = strings.TrimSpace(tag)
		if tag == "" || tag == "全部" {
			continue
		}
		args = append(args, tag)
		where = append(where, fmt.Sprintf("$%d = ANY(i.tags)", len(args)))
	}
	whereSQL := strings.Join(where, " AND ")
	var total int
	if err := a.db.QueryRow(c, "SELECT COUNT(*) FROM prompt_items i JOIN prompt_sources s ON s.id=i.source_id WHERE "+whereSQL, args...).Scan(&total); err != nil {
		fail(c, http.StatusInternalServerError, "提示词读取失败")
		return
	}
	args = append(args, pageSize, (page-1)*pageSize)
	rows, err := a.db.Query(c, `SELECT i.item_id, i.title, i.prompt, i.description, i.cover_url, i.reference_image_urls, i.tags, i.source_url, s.id, s.name, s.homepage
		FROM prompt_items i JOIN prompt_sources s ON s.id=i.source_id WHERE `+whereSQL+` ORDER BY s.sort_order ASC, s.created_at ASC, i.title ASC LIMIT $`+strconv.Itoa(len(args)-1)+` OFFSET $`+strconv.Itoa(len(args)), args...)
	if err != nil {
		fail(c, http.StatusInternalServerError, "提示词读取失败")
		return
	}
	defer rows.Close()
	items := []promptItemRecord{}
	tagSet, categorySet := map[string]bool{}, map[string]bool{}
	for rows.Next() {
		var item promptItemRecord
		var homepage string
		if rows.Scan(&item.ID, &item.Title, &item.Prompt, &item.Description, &item.CoverURL, &item.ReferenceImageURLs, &item.Tags, &item.SourceURL, &item.SourceID, &item.Category, &homepage) == nil {
			item.GithubURL = item.SourceURL
			if item.GithubURL == "" {
				item.GithubURL = homepage
			}
			items = append(items, item)
		}
	}
	metaRows, err := a.db.Query(c, "SELECT DISTINCT s.name, unnest(i.tags) FROM prompt_items i JOIN prompt_sources s ON s.id=i.source_id WHERE "+whereSQL, args[:len(args)-2]...)
	if err == nil {
		defer metaRows.Close()
		for metaRows.Next() {
			var name, tag string
			if metaRows.Scan(&name, &tag) == nil {
				if name != "" {
					categorySet[name] = true
				}
				if tag != "" {
					tagSet[tag] = true
				}
			}
		}
	}
	c.JSON(http.StatusOK, gin.H{"items": items, "tags": sortedKeys(tagSet), "categories": sortedKeys(categorySet), "total": total})
}

func (a *app) listPromptSourceItems(c *gin.Context) {
	if _, ok := a.currentUser(c); !ok {
		fail(c, http.StatusUnauthorized, "请先登录")
		return
	}
	a.listPromptItems(c, false)
}

func (a *app) listAdminPromptSourceItems(c *gin.Context) {
	if _, ok := a.requireAdmin(c); !ok {
		return
	}
	a.listPromptItems(c, true)
}

func (a *app) refreshAdminPromptSource(c *gin.Context) {
	if _, ok := a.requireAdmin(c); !ok {
		return
	}
	result := a.refreshPromptSource(c, c.Param("id"))
	if result.LastError != "" {
		fail(c, http.StatusBadGateway, result.LastError)
		return
	}
	c.JSON(http.StatusOK, result)
}

func (a *app) refreshAllAdminPromptSources(c *gin.Context) {
	if _, ok := a.requireAdmin(c); !ok {
		return
	}
	rows, err := a.db.Query(c, "SELECT id FROM prompt_sources WHERE enabled=TRUE ORDER BY sort_order ASC, created_at ASC")
	if err != nil {
		fail(c, http.StatusInternalServerError, "提示词来源读取失败")
		return
	}
	defer rows.Close()
	results := []promptSourceRefreshResult{}
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil {
			results = append(results, a.refreshPromptSource(c, id))
		}
	}
	successCount, total := 0, 0
	for _, result := range results {
		total += result.Count
		if result.Success {
			successCount++
		}
	}
	c.JSON(http.StatusOK, gin.H{"results": results, "total": total, "successCount": successCount, "failureCount": len(results) - successCount})
}

type promptSourceRefreshResult struct {
	SourceID      string `json:"sourceId"`
	SourceName    string `json:"sourceName"`
	Count         int    `json:"count"`
	LastSuccessAt string `json:"lastSuccessAt"`
	LastError     string `json:"lastError"`
	Success       bool   `json:"success"`
}

func (a *app) refreshPromptSource(ctx context.Context, id string) promptSourceRefreshResult {
	var name, sourceURL, homepage string
	if err := a.db.QueryRow(ctx, "SELECT name, url, homepage FROM prompt_sources WHERE id=$1", id).Scan(&name, &sourceURL, &homepage); err != nil {
		return promptSourceRefreshResult{SourceID: id, LastError: "提示词来源不存在"}
	}
	result := promptSourceRefreshResult{SourceID: id, SourceName: name}
	items, err := fetchPromptSourceItems(ctx, id, name, sourceURL, homepage)
	if err != nil {
		result.LastError = err.Error()
		_, _ = a.db.Exec(ctx, "UPDATE prompt_sources SET last_error=$1, updated_at=NOW() WHERE id=$2", result.LastError, id)
		return result
	}
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		result.LastError = "提示词缓存保存失败"
		return result
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err = tx.Exec(ctx, "DELETE FROM prompt_items WHERE source_id=$1", id); err != nil {
		result.LastError = "提示词缓存保存失败"
		return result
	}
	for _, item := range items {
		if _, err = tx.Exec(ctx, "INSERT INTO prompt_items (source_id, item_id, title, prompt, description, cover_url, reference_image_urls, tags, source_url) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)", id, item.ID, item.Title, item.Prompt, item.Description, item.CoverURL, item.ReferenceImageURLs, item.Tags, item.SourceURL); err != nil {
			result.LastError = "提示词缓存保存失败"
			return result
		}
	}
	lastSuccessAt := time.Now().UTC()
	if _, err = tx.Exec(ctx, "UPDATE prompt_sources SET item_count=$1, last_success_at=$2, last_error='', updated_at=NOW() WHERE id=$3", len(items), lastSuccessAt, id); err != nil {
		result.LastError = "提示词缓存保存失败"
		return result
	}
	if err = tx.Commit(ctx); err != nil {
		result.LastError = "提示词缓存保存失败"
		return result
	}
	result.Count = len(items)
	result.LastSuccessAt = lastSuccessAt.Format(time.RFC3339)
	result.Success = true
	return result
}

func fetchPromptSourceItems(ctx context.Context, sourceID, sourceName, sourceURL, homepage string) ([]promptItemRecord, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, sourceURL, nil)
	if err != nil {
		return nil, err
	}
	response, err := (&http.Client{Timeout: 20 * time.Second}).Do(request)
	if err != nil {
		return nil, fmt.Errorf("「%s」拉取失败：%v", sourceName, err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, 10<<20))
	if err != nil {
		return nil, fmt.Errorf("「%s」读取失败", sourceName)
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, fmt.Errorf("「%s」拉取失败：HTTP %d", sourceName, response.StatusCode)
	}
	var data any
	if err = json.Unmarshal(body, &data); err != nil {
		return nil, fmt.Errorf("「%s」JSON 格式错误", sourceName)
	}
	if record, ok := data.(map[string]any); ok {
		if prompts, ok := record["prompts"].([]any); ok {
			data = prompts
		}
	}
	values, ok := data.([]any)
	if !ok {
		return nil, fmt.Errorf("「%s」格式错误：根节点必须是数组", sourceName)
	}
	items := []promptItemRecord{}
	for index, value := range values {
		record, ok := value.(map[string]any)
		if !ok {
			continue
		}
		title := strings.TrimSpace(stringField(record["title"]))
		prompt := strings.TrimSpace(stringField(record["prompt"]))
		if title == "" || prompt == "" {
			continue
		}
		itemID := strings.TrimSpace(stringField(record["id"]))
		if itemID == "" {
			itemID = fmt.Sprintf("%s-%04d", sourceID, index+1)
		}
		references := append(stringArrayField(record["referenceImageUrls"]), mediaURLs(record["media"])...)
		for i, value := range references {
			references[i] = absolutePromptURL(sourceURL, value)
		}
		coverURL := absolutePromptURL(sourceURL, stringField(record["coverUrl"]))
		if coverURL == "" && len(references) > 0 {
			coverURL = references[0]
		}
		sourceLink := absolutePromptURL(sourceURL, stringField(record["sourceUrl"]))
		if sourceLink == "" {
			sourceLink = homepage
		}
		items = append(items, promptItemRecord{ID: itemID, Title: title, Prompt: prompt, Description: strings.TrimSpace(stringField(record["description"])), CoverURL: coverURL, ReferenceImageURLs: references, Tags: stringArrayField(record["tags"]), SourceURL: sourceLink})
	}
	return items, nil
}

func normalizePromptSourceInput(name, sourceURL, homepage string) (string, string, string, bool) {
	name = strings.TrimSpace(name)
	sourceURL = strings.TrimSpace(sourceURL)
	homepage = strings.TrimSpace(homepage)
	return name, sourceURL, homepage, name != "" && validHTTPURL(sourceURL) && (homepage == "" || validHTTPURL(homepage))
}

func validHTTPURL(value string) bool {
	parsed, err := url.ParseRequestURI(value)
	return err == nil && (strings.HasPrefix(value, "http://") || strings.HasPrefix(value, "https://")) && parsed != nil
}

func stringField(value any) string {
	text, _ := value.(string)
	return text
}

func stringArrayField(value any) []string {
	values, ok := value.([]any)
	if !ok {
		return []string{}
	}
	result := []string{}
	for _, value := range values {
		text := strings.TrimSpace(stringField(value))
		if text != "" {
			result = append(result, text)
		}
	}
	return result
}

func mediaURLs(value any) []string {
	values, ok := value.([]any)
	if !ok {
		return []string{}
	}
	result := []string{}
	for _, value := range values {
		record, ok := value.(map[string]any)
		if !ok {
			continue
		}
		if text := strings.TrimSpace(stringField(record["url"])); text != "" {
			result = append(result, text)
		}
	}
	return result
}

func absolutePromptURL(baseURL, value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return ""
	}
	parsed, err := url.Parse(value)
	if err == nil && parsed.IsAbs() {
		return value
	}
	base, err := url.Parse(baseURL)
	if err != nil {
		return value
	}
	return base.ResolveReference(parsed).String()
}

func positiveQueryInt(c *gin.Context, key string, fallback, minValue, maxValue int) int {
	value, err := strconv.Atoi(c.Query(key))
	if err != nil {
		return fallback
	}
	if value < minValue {
		return minValue
	}
	if value > maxValue {
		return maxValue
	}
	return value
}

func sortedKeys(values map[string]bool) []string {
	keys := make([]string, 0, len(values))
	for key := range values {
		keys = append(keys, key)
	}
	for i := 0; i < len(keys); i++ {
		for j := i + 1; j < len(keys); j++ {
			if keys[j] < keys[i] {
				keys[i], keys[j] = keys[j], keys[i]
			}
		}
	}
	return keys
}
