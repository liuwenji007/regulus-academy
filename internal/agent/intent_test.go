package agent

import "testing"

func TestWantsExercise(t *testing.T) {
	if !wantsExercise("开始练习") {
		t.Fatal("应识别开始练习")
	}
	if !wantsExercise("再来一道") {
		t.Fatal("应识别再来一道")
	}
	if !wantsExercise("继续学习") {
		t.Fatal("应识别继续学习")
	}
	if wantsExercise("开始讲 WaitGroup") {
		t.Fatal("不应因「开始讲」误触发")
	}
	if wantsExercise("什么是 channel") {
		t.Fatal("普通提问不应触发练习")
	}
	if wantsExercise("我今天想继续学习别的") {
		t.Fatal("长句不应误触继续学习")
	}
}

func TestWantsBackToExplain(t *testing.T) {
	if !wantsBackToExplain("不懂") {
		t.Fatal("应识别不懂")
	}
}

func TestWantsNewExercise(t *testing.T) {
	if !wantsNewExercise("换一题") {
		t.Fatal("应识别换题")
	}
}

func TestWantsRealWorldCase(t *testing.T) {
	if !wantsRealWorldCase("实际案例") {
		t.Fatal("应识别实际案例")
	}
}

func TestWantsSkipMastery(t *testing.T) {
	for _, msg := range []string{"我已经掌握了，下一节", "已经掌握", "我已经掌握了", "差不多了，下一节吧", "申请完成"} {
		if !wantsSkipMastery(msg) {
			t.Fatalf("应识别已掌握申请: %q", msg)
		}
	}
	for _, msg := range []string{"下一节", "下一个节点", "进入下一章"} {
		if wantsSkipMastery(msg) {
			t.Fatalf("纯切节表述应走 wantsStartNext，不应触发掌握度评估: %q", msg)
		}
	}
	if wantsSkipMastery("怎么掌握 channel") {
		t.Fatal("普通提问不应触发")
	}
	if wantsSkipMastery("None和null是差不多还是undefined") {
		t.Fatal("比较提问里的「差不多」不应触发申请掌握")
	}
	if wantsSkipMastery("None和null是差不多了还是undefined") {
		t.Fatal("比较提问里的「差不多了」不应触发申请掌握")
	}
	if !wantsSkipMastery("差不多") {
		t.Fatal("单独发送「差不多」仍应视为申请掌握")
	}
	if !wantsSkipMastery("差不多。") {
		t.Fatal("带句号的「差不多。」仍应视为申请掌握")
	}
	if wantsSkipMastery("还没完全掌握，能再讲讲吗") {
		t.Fatal("否定掌握不应触发跳过")
	}
}

func TestWantsStartNext(t *testing.T) {
	for _, msg := range []string{"下一节", "下一个节点", "进入下一课"} {
		if !wantsStartNext(msg) {
			t.Fatalf("应识别切节: %q", msg)
		}
	}
	if wantsStartNext("已经掌握") {
		t.Fatal("仅掌握不应触发下一节")
	}
}

func TestShouldGradeAsExerciseRetry(t *testing.T) {
	if !shouldGradeAsExerciseRetry("goroutine 更轻量") {
		t.Fatal("应视为重交答案")
	}
	if shouldGradeAsExerciseRetry("再来一道") {
		t.Fatal("换题触发词不应走批改")
	}
	if shouldGradeAsExerciseRetry("不懂，回讲解") {
		t.Fatal("回讲解不应走批改")
	}
}
