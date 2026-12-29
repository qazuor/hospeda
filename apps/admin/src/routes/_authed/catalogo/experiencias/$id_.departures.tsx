import { createFileRoute } from '@tanstack/react-router';
import { experienceTabs, PageTabs } from '@/components/layout/PageTabs';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { ExperienceDeparturesSection } from '@/features/experience/components/ExperienceDeparturesSection';

/** Departures and reservations of one experience (HOS-1040). */
export const Route = createFileRoute('/_authed/catalogo/experiencias/$id_/departures')({
    component: ExperienceDeparturesPage
});

function ExperienceDeparturesPage() {
    const { id } = Route.useParams();
    return (
        <SidebarPageLayout titleKey="admin-pages.titles.experiencesView">
            <div className="space-y-4">
                <PageTabs
                    tabs={experienceTabs}
                    basePath={`/catalogo/experiencias/${id}`}
                />
                <ExperienceDeparturesSection
                    key={id}
                    experienceId={id}
                />
            </div>
        </SidebarPageLayout>
    );
}
