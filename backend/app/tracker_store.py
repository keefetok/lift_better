from __future__ import annotations

import json
from pathlib import Path
from typing import Literal, Optional
from pydantic import BaseModel, Field

ExerciseCategory = Literal[
    "comp_squat",
    "squat_var",
    "comp_bench",
    "bench_var",
    "comp_deadlift",
    "deadlift_var",
    "accessory",
    "warmup",
]


class AthleteProfile(BaseModel):
    squat_1rm: float = 190.0
    bench_1rm: float = 120.0
    deadlift_1rm: float = 207.5
    competition_date: Optional[str] = "2027-02-20"
    unit: Literal["kg", "lb"] = "kg"


class ExerciseEntry(BaseModel):
    id: str
    name: str
    category: ExerciseCategory = "accessory"
    coach_notes: str = ""
    sets: int = 3
    rep_scheme: str = "5"  # Supports "3", "5-8", "10-12", "10/side", "5 breaths"
    intensity: str = ""    # Supports "6", "7.5", "-10%", "78%", etc.
    target_load: Optional[float] = None
    actual_load: Optional[float] = None
    actual_reps: Optional[int] = None
    rpe: Optional[float] = None


class WorkoutDay(BaseModel):
    id: str
    day_label: str         # e.g., "Day 1"
    split_name: str        # e.g., "Monday — Primary Squat & Bench"
    reflection: str = ""
    exercises: list[ExerciseEntry] = Field(default_factory=list)


class TrainingWeek(BaseModel):
    week_number: int
    title: str
    general_notes: str = ""
    days: list[WorkoutDay] = Field(default_factory=list)


class ProgramData(BaseModel):
    program_name: str = "Meet Prep Block"
    profile: AthleteProfile = Field(default_factory=AthleteProfile)
    weeks: list[TrainingWeek] = Field(default_factory=list)


def _seed_default_program() -> ProgramData:
    """
    Seed a realistic 3-week RTS-style powerlifting block modeled on the user's sheet
    so week-to-week swiping, rep ranges (5-8, 10-12), -10% backoffs, and SBD summaries
    work immediately out of the box.
    """
    return ProgramData(
        program_name="Powerlifting Block 1",
        profile=AthleteProfile(
            squat_1rm=190.0,
            bench_1rm=120.0,
            deadlift_1rm=207.5,
            competition_date="2027-02-20",
            unit="kg",
        ),
        weeks=[
            TrainingWeek(
                week_number=1,
                title="Week 1 — Intro / Volume",
                general_notes="Focus on rooting feet and consistent bar path on squats.",
                days=[
                    WorkoutDay(
                        id="w1-d1",
                        day_label="Day 1",
                        split_name="Monday · Squat & Bench",
                        reflection=" brace felt solid; keep elbows tucked on soft-touch bench.",
                        exercises=[
                            ExerciseEntry(
                                id="w1-d1-e1",
                                name="90/90 Hip Lift",
                                category="warmup",
                                coach_notes="Breathing prep",
                                sets=2,
                                rep_scheme="5 breaths",
                            ),
                            ExerciseEntry(
                                id="w1-d1-e2",
                                name="Front Foot Elevated Split Squat",
                                category="squat_var",
                                sets=2,
                                rep_scheme="5",
                                actual_load=10.0,
                                actual_reps=5,
                            ),
                            ExerciseEntry(
                                id="w1-d1-e3",
                                name="Competition Squat",
                                category="comp_squat",
                                coach_notes="Top triple",
                                sets=1,
                                rep_scheme="3",
                                intensity="RPE 5",
                                target_load=142.5,
                                actual_load=120.0,
                                actual_reps=3,
                                rpe=5.0,
                            ),
                            ExerciseEntry(
                                id="w1-d1-e4",
                                name="Competition Squat",
                                category="comp_squat",
                                coach_notes="Back-off sets (-10%)",
                                sets=3,
                                rep_scheme="3",
                                intensity="-10%",
                                target_load=107.5,
                                actual_load=107.5,
                                actual_reps=3,
                                rpe=5.0,
                            ),
                            ExerciseEntry(
                                id="w1-d1-e5",
                                name="Soft Touch Bench Press",
                                category="bench_var",
                                sets=3,
                                rep_scheme="5-8",
                                intensity="RPE 5",
                                target_load=85.0,
                                actual_load=85.0,
                                actual_reps=7,
                                rpe=5.0,
                            ),
                            ExerciseEntry(
                                id="w1-d1-e6",
                                name="Smith Machine Row",
                                category="accessory",
                                sets=2,
                                rep_scheme="5",
                                intensity="RPE 7",
                                actual_load=80.0,
                                actual_reps=5,
                                rpe=6.0,
                            ),
                            ExerciseEntry(
                                id="w1-d1-e7",
                                name="Neutral Grip Lat Pulldown",
                                category="accessory",
                                sets=2,
                                rep_scheme="10-12",
                                intensity="RPE 8",
                                actual_load=86.0,
                                actual_reps=11,
                                rpe=8.0,
                            ),
                            ExerciseEntry(
                                id="w1-d1-e8",
                                name="Cable Lateral Raise",
                                category="accessory",
                                sets=2,
                                rep_scheme="12-15",
                                intensity="RPE 8",
                                actual_load=25.0,
                                actual_reps=14,
                                rpe=8.0,
                            ),
                        ],
                    ),
                    WorkoutDay(
                        id="w1-d2",
                        day_label="Day 2",
                        split_name="Wednesday · Competition Bench & Deadlift",
                        reflection="Slack pull patient off the floor.",
                        exercises=[
                            ExerciseEntry(
                                id="w1-d2-e1",
                                name="Competition Bench Press",
                                category="comp_bench",
                                sets=1,
                                rep_scheme="1",
                                intensity="RPE 6",
                                target_load=102.5,
                                actual_load=102.5,
                                actual_reps=1,
                                rpe=6.0,
                            ),
                            ExerciseEntry(
                                id="w1-d2-e2",
                                name="Competition Bench Press",
                                category="comp_bench",
                                sets=3,
                                rep_scheme="4",
                                intensity="RPE 6.5",
                                target_load=90.0,
                                actual_load=90.0,
                                actual_reps=4,
                                rpe=6.5,
                            ),
                            ExerciseEntry(
                                id="w1-d2-e3",
                                name="Competition Deadlift",
                                category="comp_deadlift",
                                sets=2,
                                rep_scheme="2",
                                intensity="RPE 6",
                                target_load=167.5,
                                actual_load=167.5,
                                actual_reps=2,
                                rpe=6.0,
                            ),
                            ExerciseEntry(
                                id="w1-d2-e4",
                                name="Paused Romanian Deadlift",
                                category="deadlift_var",
                                sets=3,
                                rep_scheme="6-8",
                                intensity="RPE 7",
                                target_load=120.0,
                                actual_load=120.0,
                                actual_reps=7,
                                rpe=7.0,
                            ),
                        ],
                    ),
                ],
            ),
            TrainingWeek(
                week_number=2,
                title="Week 2 — Progression",
                general_notes="Small load jump while holding bar speed crisp.",
                days=[
                    WorkoutDay(
                        id="w2-d1",
                        day_label="Day 1",
                        split_name="Monday · Squat & Bench",
                        reflection="Warm-up stance width dialed in for split squats.",
                        exercises=[
                            ExerciseEntry(
                                id="w2-d1-e1",
                                name="90/90 Hip Lift",
                                category="warmup",
                                coach_notes="Breathing prep",
                                sets=2,
                                rep_scheme="5 breaths",
                            ),
                            ExerciseEntry(
                                id="w2-d1-e2",
                                name="Front Foot Elevated Split Squat",
                                category="squat_var",
                                sets=2,
                                rep_scheme="5",
                                actual_load=15.0,
                                actual_reps=5,
                            ),
                            ExerciseEntry(
                                id="w2-d1-e3",
                                name="Competition Squat",
                                category="comp_squat",
                                coach_notes="Top triple",
                                sets=1,
                                rep_scheme="3",
                                intensity="RPE 6",
                                target_load=147.5,
                                actual_load=125.0,
                                actual_reps=3,
                                rpe=5.5,
                            ),
                            ExerciseEntry(
                                id="w2-d1-e4",
                                name="Competition Squat",
                                category="comp_squat",
                                coach_notes="Back-off sets (-10%)",
                                sets=3,
                                rep_scheme="3",
                                intensity="-10%",
                                target_load=112.5,
                                actual_load=112.5,
                                actual_reps=3,
                                rpe=5.5,
                            ),
                            ExerciseEntry(
                                id="w2-d1-e5",
                                name="Soft Touch Bench Press",
                                category="bench_var",
                                sets=3,
                                rep_scheme="5-8",
                                intensity="RPE 6",
                                target_load=87.5,
                                actual_load=87.5,
                                actual_reps=7,
                                rpe=6.0,
                            ),
                            ExerciseEntry(
                                id="w2-d1-e6",
                                name="Smith Machine Row",
                                category="accessory",
                                sets=2,
                                rep_scheme="5",
                                intensity="RPE 8",
                                actual_load=90.0,
                                actual_reps=5,
                                rpe=7.0,
                            ),
                            ExerciseEntry(
                                id="w2-d1-e7",
                                name="Neutral Grip Lat Pulldown",
                                category="accessory",
                                sets=2,
                                rep_scheme="10-12",
                                intensity="RPE 8",
                                actual_load=91.0,
                                actual_reps=11,
                                rpe=7.5,
                            ),
                            ExerciseEntry(
                                id="w2-d1-e8",
                                name="Cable Lateral Raise",
                                category="accessory",
                                sets=2,
                                rep_scheme="12-15",
                                intensity="RPE 8",
                                actual_load=30.0,
                                actual_reps=13,
                                rpe=8.5,
                            ),
                        ],
                    ),
                    WorkoutDay(
                        id="w2-d2",
                        day_label="Day 2",
                        split_name="Wednesday · Competition Bench & Deadlift",
                        reflection="Heavy single moved like an opener.",
                        exercises=[
                            ExerciseEntry(
                                id="w2-d2-e1",
                                name="Competition Bench Press",
                                category="comp_bench",
                                sets=1,
                                rep_scheme="1",
                                intensity="RPE 7",
                                target_load=107.5,
                                actual_load=107.5,
                                actual_reps=1,
                                rpe=6.5,
                            ),
                            ExerciseEntry(
                                id="w2-d2-e2",
                                name="Competition Bench Press",
                                category="comp_bench",
                                sets=3,
                                rep_scheme="4",
                                intensity="RPE 7",
                                target_load=92.5,
                                actual_load=92.5,
                                actual_reps=4,
                                rpe=7.0,
                            ),
                            ExerciseEntry(
                                id="w2-d2-e3",
                                name="Competition Deadlift",
                                category="comp_deadlift",
                                sets=2,
                                rep_scheme="2",
                                intensity="RPE 6.5",
                                target_load=175.0,
                                actual_load=175.0,
                                actual_reps=2,
                                rpe=6.5,
                            ),
                            ExerciseEntry(
                                id="w2-d2-e4",
                                name="Paused Romanian Deadlift",
                                category="deadlift_var",
                                sets=3,
                                rep_scheme="6-8",
                                intensity="RPE 7.5",
                                target_load=125.0,
                                actual_load=125.0,
                                actual_reps=7,
                                rpe=7.5,
                            ),
                        ],
                    ),
                ],
            ),
            TrainingWeek(
                week_number=3,
                title="Week 3 — Overreach / Peak",
                general_notes="Log actual loads & RPEs as you complete each session.",
                days=[
                    WorkoutDay(
                        id="w3-d1",
                        day_label="Day 1",
                        split_name="Monday · Squat & Bench",
                        reflection="",
                        exercises=[
                            ExerciseEntry(
                                id="w3-d1-e1",
                                name="90/90 Hip Lift",
                                category="warmup",
                                coach_notes="Breathing prep",
                                sets=2,
                                rep_scheme="5 breaths",
                            ),
                            ExerciseEntry(
                                id="w3-d1-e2",
                                name="Front Foot Elevated Split Squat",
                                category="squat_var",
                                sets=2,
                                rep_scheme="5",
                                target_load=17.5,
                                actual_load=17.5,
                                actual_reps=5,
                            ),
                            ExerciseEntry(
                                id="w3-d1-e3",
                                name="Competition Squat",
                                category="comp_squat",
                                coach_notes="Top triple",
                                sets=1,
                                rep_scheme="3",
                                intensity="RPE 6.5",
                                target_load=155.0,
                                actual_load=130.0,
                                actual_reps=3,
                                rpe=6.0,
                            ),
                            ExerciseEntry(
                                id="w3-d1-e4",
                                name="Competition Squat",
                                category="comp_squat",
                                coach_notes="Back-off sets (-10%)",
                                sets=3,
                                rep_scheme="3",
                                intensity="-10%",
                                target_load=117.5,
                                actual_load=117.5,
                                actual_reps=3,
                                rpe=6.0,
                            ),
                            ExerciseEntry(
                                id="w3-d1-e5",
                                name="Soft Touch Bench Press",
                                category="bench_var",
                                sets=3,
                                rep_scheme="5-8",
                                intensity="RPE 6.5",
                                target_load=90.0,
                            ),
                            ExerciseEntry(
                                id="w3-d1-e6",
                                name="Smith Machine Row",
                                category="accessory",
                                sets=2,
                                rep_scheme="5",
                                intensity="RPE 8",
                                target_load=100.0,
                            ),
                            ExerciseEntry(
                                id="w3-d1-e7",
                                name="Neutral Grip Lat Pulldown",
                                category="accessory",
                                sets=2,
                                rep_scheme="10-12",
                                intensity="RPE 8",
                                target_load=93.0,
                            ),
                            ExerciseEntry(
                                id="w3-d1-e8",
                                name="Cable Lateral Raise",
                                category="accessory",
                                sets=2,
                                rep_scheme="12-15",
                                intensity="RPE 8",
                                target_load=32.5,
                            ),
                        ],
                    ),
                    WorkoutDay(
                        id="w3-d2",
                        day_label="Day 2",
                        split_name="Wednesday · Competition Bench & Deadlift",
                        reflection="",
                        exercises=[
                            ExerciseEntry(
                                id="w3-d2-e1",
                                name="Competition Bench Press",
                                category="comp_bench",
                                sets=1,
                                rep_scheme="1",
                                intensity="RPE 7.5",
                                target_load=110.0,
                            ),
                            ExerciseEntry(
                                id="w3-d2-e2",
                                name="Competition Bench Press",
                                category="comp_bench",
                                sets=3,
                                rep_scheme="4",
                                intensity="RPE 7.5",
                                target_load=95.0,
                            ),
                            ExerciseEntry(
                                id="w3-d2-e3",
                                name="Competition Deadlift",
                                category="comp_deadlift",
                                sets=2,
                                rep_scheme="2",
                                intensity="RPE 7",
                                target_load=182.5,
                            ),
                            ExerciseEntry(
                                id="w3-d2-e4",
                                name="Paused Romanian Deadlift",
                                category="deadlift_var",
                                sets=3,
                                rep_scheme="6-8",
                                intensity="RPE 8",
                                target_load=130.0,
                            ),
                        ],
                    ),
                ],
            ),
        ],
    )


def load_program(storage_dir: Path) -> ProgramData:
    tracker_file = storage_dir / "program_tracker.json"
    if not tracker_file.exists():
        seeded = _seed_default_program()
        save_program(storage_dir, seeded)
        return seeded
    return ProgramData.model_validate_json(tracker_file.read_text(encoding="utf-8"))


def save_program(storage_dir: Path, program: ProgramData) -> ProgramData:
    storage_dir.mkdir(parents=True, exist_ok=True)
    tracker_file = storage_dir / "program_tracker.json"
    tracker_file.write_text(
        json.dumps(program.model_dump(), indent=2),
        encoding="utf-8",
    )
    return program
