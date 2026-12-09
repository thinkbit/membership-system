import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Layers } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { formatLevelDues, formatMaxMembers, LEVEL_APPROVAL_LABELS } from "@/lib/domain/membership-level";
import { getPublicJoinData } from "@/lib/levels";

export async function generateMetadata({ params }: PageProps<"/apply/[slug]">): Promise<Metadata> {
  const data = await getPublicJoinData((await params).slug);
  return { title: data ? `Join ${data.org.name}` : "Join" };
}

/**
 * Public join page (no sign-in). Lists only ACTIVE (not archived) levels, in the order officers
 * set, with their description, dues and member limit. "Apply" opens the join form
 * /o/<slug>/join with that level picked (MEM-04); this page never shows private data. loading.tsx and error.tsx cover the other states.
 */
export default async function JoinPage({ params }: PageProps<"/apply/[slug]">) {
  const data = await getPublicJoinData((await params).slug);
  if (!data) notFound();
  const { org, levels } = data;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Join {org.name}</h1>
        <p className="text-sm text-muted-foreground">Choose a membership level to apply.</p>
      </div>

      {levels.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No open membership levels"
          description="This organization is not accepting applications right now."
        />
      ) : (
        <ol aria-label="Membership levels" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {levels.map((level) => (
            <li key={level.id}>
              <Card className="h-full">
                <CardHeader>
                  <CardTitle>{level.name}</CardTitle>
                  <CardDescription className="text-base font-semibold text-foreground">
                    {formatLevelDues(level.dues_centavos, level.period)}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  {level.description && <p className="text-muted-foreground">{level.description}</p>}
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="outline">
                      {level.approval === "review" ? LEVEL_APPROVAL_LABELS.review : "Instant approval"}
                    </Badge>
                    {level.max_members !== null && (
                      <Badge variant="outline">{formatMaxMembers(level.max_members)}</Badge>
                    )}
                  </div>
                </CardContent>
                <CardFooter className="mt-auto">
                  <Button asChild className="w-full">
                    <Link href={`/o/${org.slug}/join?level=${level.id}`} aria-label={`Apply for ${level.name}`}>
                      Apply
                    </Link>
                  </Button>
                </CardFooter>
              </Card>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
