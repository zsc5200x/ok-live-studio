package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	dy "github.com/jwwsjlm/douyinLive/v2"
	pb "github.com/jwwsjlm/douyinlive-proto/generated/new_douyin"
	"google.golang.org/protobuf/proto"
)

func TestTextOnly(t *testing.T) {
	chat := &pb.Webcast_Im_ChatMessage{
		Common:  &pb.Webcast_Im_Common{MsgId: 18446744073709551614},
		User:    &pb.Webcast_Data_User{Nickname: " 访客 ", Signature: "不应传递"},
		Content: " 你好🌙\n第二行 ",
	}
	body, err := proto.Marshal(chat)
	if err != nil {
		t.Fatal(err)
	}
	raw := &pb.Webcast_Im_Message{Method: dy.WebcastChatMessage, Payload: body}
	message := &dy.LiveMessage{ReceivedAt: time.UnixMilli(1000), Raw: raw, Title: "不应传递"}
	for _, fromParsed := range []bool{false, true} {
		if fromParsed {
			message.Parsed = chat
		}
		got, ok := comment(message)
		if !ok || got.Name != "访客" || got.Text != "你好🌙\n第二行" || got.ID != "18446744073709551614" || got.Time != 1000 {
			t.Fatalf("unexpected message: %+v", got)
		}
		data, err := json.Marshal(got)
		if err != nil || strings.Contains(string(data), "不应传递") || strings.Contains(string(data), "\n") {
			t.Fatal("unexpected metadata or line break")
		}
	}
	raw.MsgId = 7
	if got, _ := comment(message); got.ID != "7" {
		t.Fatal("raw id not used")
	}
	for _, kind := range []string{dy.WebcastLikeMessage, dy.WebcastGiftMessage, dy.WebcastMemberMessage, dy.WebcastControlMessage} {
		raw.Method = kind
		if _, ok := comment(message); ok {
			t.Fatal("unexpected non-chat message")
		}
	}
}

func TestInvalidMessages(t *testing.T) {
	raw := &pb.Webcast_Im_Message{Method: dy.WebcastChatMessage, Payload: []byte{0xff}}
	for _, msg := range []*dy.LiveMessage{
		nil, {}, {Raw: raw},
		{Raw: raw, Parsed: &pb.Webcast_Im_ChatMessage{Content: "无用户"}},
		{Raw: raw, Parsed: &pb.Webcast_Im_ChatMessage{User: &pb.Webcast_Data_User{Nickname: "观众"}, Content: "   "}},
	} {
		if _, ok := comment(msg); ok {
			t.Fatal("unexpected invalid message")
		}
	}
}

func TestStatus(t *testing.T) {
	for err, want := range map[error]string{
		dy.ErrRoomNotFound: "not_found", context.DeadlineExceeded: "timeout",
		dy.ErrLiveStatusUnknown: "unknown", errors.New("网络异常"): "interrupted",
		fmt.Errorf("%w: %w", dy.ErrLiveStatusUnknown, dy.ErrUpstreamAccessRestricted): "restricted",
	} {
		if got := failure(err); got != want {
			t.Fatalf("%v => %s", err, got)
		}
	}
}
