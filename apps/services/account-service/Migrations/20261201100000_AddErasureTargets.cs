using AccountService.Data;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AccountService.Migrations
{
    /// <inheritdoc />
    [DbContext(typeof(AccountDbContext))]
    [Migration("20261201100000_AddErasureTargets")]
    public partial class AddErasureTargets : Migration
    {
        private static readonly string[] KeyColumns = { "AccountId", "Target" };

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Every pending row so far is a property-service row, so the column default names that target.
            migrationBuilder.DropPrimaryKey(name: "PK_PendingPropertyErasures", table: "PendingPropertyErasures");
            migrationBuilder.RenameTable(name: "PendingPropertyErasures", newName: "PendingErasures");
            migrationBuilder.RenameIndex(
                name: "IX_PendingPropertyErasures_NextAttemptAt",
                table: "PendingErasures",
                newName: "IX_PendingErasures_NextAttemptAt");
            migrationBuilder.AddColumn<string>(
                name: "Target",
                table: "PendingErasures",
                type: "text",
                nullable: false,
                defaultValue: "property-service");
            migrationBuilder.AlterColumn<string>(
                name: "Target",
                table: "PendingErasures",
                type: "text",
                nullable: false,
                oldClrType: typeof(string),
                oldType: "text",
                oldDefaultValue: "property-service");
            migrationBuilder.AddPrimaryKey(
                name: "PK_PendingErasures",
                table: "PendingErasures",
                columns: KeyColumns);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Rows of other targets go. The property-service rows stay, and the key on AccountId holds again.
            migrationBuilder.Sql("DELETE FROM \"PendingErasures\" WHERE \"Target\" <> 'property-service';");
            migrationBuilder.DropPrimaryKey(name: "PK_PendingErasures", table: "PendingErasures");
            migrationBuilder.DropColumn(name: "Target", table: "PendingErasures");
            migrationBuilder.RenameIndex(
                name: "IX_PendingErasures_NextAttemptAt",
                table: "PendingErasures",
                newName: "IX_PendingPropertyErasures_NextAttemptAt");
            migrationBuilder.RenameTable(name: "PendingErasures", newName: "PendingPropertyErasures");
            migrationBuilder.AddPrimaryKey(
                name: "PK_PendingPropertyErasures",
                table: "PendingPropertyErasures",
                column: "AccountId");
        }
    }
}
