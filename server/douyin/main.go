// 仅在工作台订阅时运行。标准输入随本机请求关闭，标准输出只传房间状态和文字评论。
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"time"

	dy "github.com/jwwsjlm/douyinLive/v2"
	pb "github.com/jwwsjlm/douyinlive-proto/generated/new_douyin"
	"google.golang.org/protobuf/proto"
)

type event struct {
	Type   string `json:"type"`
	Status string `json:"status,omitempty"`
	Room   string `json:"room,omitempty"`
	Anchor string `json:"anchor,omitempty"`
	ID     string `json:"id,omitempty"`
	Name   string `json:"name,omitempty"`
	Text   string `json:"text,omitempty"`
	Time   int64  `json:"time,omitempty"`
}

func comment(message *dy.LiveMessage) (event, bool) {
	if message.GetMethod() != dy.WebcastChatMessage {
		return event{}, false
	}
	chat, ok := message.Parsed.(*pb.Webcast_Im_ChatMessage)
	if !ok {
		chat = &pb.Webcast_Im_ChatMessage{}
		if proto.Unmarshal(message.GetPayload(), chat) != nil {
			return event{}, false
		}
	}
	name, text := strings.TrimSpace(chat.GetUser().GetNickname()), strings.TrimSpace(chat.GetContent())
	if text == "" || name == "" || len(text) > 8192 || len(name) > 512 {
		return event{}, false
	}
	id := message.Raw.GetMsgId()
	if id == 0 {
		id = chat.GetCommon().GetMsgId()
	}
	// 保持 64 位消息编号的精度，不向工作台传递账号标识、头像地址等其他字段。
	entry := event{Type: "comment", Name: name, Text: text, Time: message.ReceivedAt.UnixMilli()}
	if id != 0 {
		entry.ID = strconv.FormatUint(id, 10)
	}
	return entry, true
}

func failure(err error) string {
	switch {
	case errors.Is(err, dy.ErrUpstreamAccessRestricted):
		return "restricted"
	case errors.Is(err, dy.ErrRoomNotFound):
		return "not_found"
	case errors.Is(err, context.DeadlineExceeded):
		return "timeout"
	case errors.Is(err, dy.ErrLiveStatusUnknown):
		return "unknown"
	default:
		return "interrupted"
	}
}

func listen(ctx context.Context, room string, emit func(event)) string {
	stream, err := dy.NewDouyinLiveWithSlog(room, slog.New(slog.DiscardHandler), "")
	if err != nil {
		return failure(err)
	}
	defer stream.Dispose()
	for {
		check, cancel := context.WithTimeout(ctx, 18*time.Second)
		state, err := stream.CheckLiveStatus(check)
		cancel()
		if err != nil {
			return failure(err)
		}
		if state.Code == dy.LiveStatusOnline {
			break
		}
		if state.Code != dy.LiveStatusOffline && state.Code != dy.LiveStatusNoRoom {
			return "unknown"
		}
		emit(event{Type: "status", Status: "offline", Room: room, Anchor: state.LiveName})
		select {
		case <-ctx.Done():
			return ""
		case <-time.After(45 * time.Second):
		}
	}

	messages := make(chan event, 128)
	sub := stream.SubscribeMethod(dy.WebcastChatMessage, func(message *dy.LiveMessage) {
		if entry, ok := comment(message); ok {
			select {
			case messages <- entry:
			case <-ctx.Done():
			}
		}
	})
	defer stream.Unsubscribe(sub)
	ready := stream.Ready()
	done := make(chan error, 1)
	go func() { done <- stream.Start() }()
	// 查到正在直播还不等于弹幕已连通，等上游握手完成再通知界面。
	select {
	case <-ctx.Done():
		return ""
	case <-time.After(30 * time.Second):
		return "timeout"
	case err := <-done:
		if errors.Is(err, dy.ErrLiveNotStarted) || stream.IsKnownOfflineStatus() {
			return "ended"
		}
		return failure(err)
	case <-ready:
		emit(event{Type: "status", Status: "online", Room: room, Anchor: stream.GetName()})
	}
	for {
		select {
		case <-ctx.Done():
			return ""
		case msg := <-messages:
			emit(msg)
		case err := <-done:
			if stream.IsKnownOfflineStatus() {
				return "ended"
			}
			return failure(err)
		}
	}
}

func main() {
	in := bufio.NewReader(os.Stdin)
	line, err := in.ReadString('\n')
	if err != nil {
		return
	}
	room, err := dy.ValidateLiveID(line)
	if err != nil {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		_, _ = io.Copy(io.Discard, in)
		cancel()
	}()
	out := json.NewEncoder(os.Stdout)
	write := func(item event) {
		if out.Encode(item) != nil {
			cancel()
		}
	}
	if status := listen(ctx, room, write); status != "" && ctx.Err() == nil {
		write(event{Type: "status", Status: status, Room: room})
	}
}
